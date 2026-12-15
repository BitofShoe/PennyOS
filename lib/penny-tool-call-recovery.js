/**
 * Generic text-embedded tool-call recovery.
 *
 * Different LLMs emit tool intent as plain text in a variety of wrappers
 * instead of (or in addition to) native `message.tool_calls`. This module
 * normalizes ALL common shapes into OpenAI-style tool_calls so any
 * tool-calling loop can continue regardless of the model's template:
 *
 *   <tool_call>{"name":"x","arguments":{...}}</tool_call>     (Qwen/Tulu)
 *   <|python_tag|>x({...})                                     (Llama 3.x)
 *   ```json\n{"name":"x","arguments":{...}}\n```               (Mistral-ish)
 *   {"name":"x","arguments":{...}} / {"function":{...}}        (bare JSON)
 *   [TOOL_CALL] {...}                                          (misc)
 *
 * Also fuzzy-matches near-miss tool names against a supplied registry list,
 * so a model that hallucinates "list_files" for registered "list_project_files"
 * still routes to the right executor. Model-agnostic by design: nothing here
 * knows or cares which model produced the text.
 */

const WRAPPER_PATTERNS = [
  /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi,
  /\[TOOL_CALL\]\s*([\s\S]*?)(?:\[\/TOOL_CALL\]|$)/gi,
  /<function_call>\s*([\s\S]*?)\s*<\/function_call>/gi,
  /```(?:json|tool)?\s*\n([\s\S]*?)\n```/g,
];

const PYTHON_TAG = /(?:<\|python_tag\|>\s*)?([a-zA-Z_][\w.]*)\s*\(\s*(\{[\s\S]*?\})\s*\)\s*(?:<\|eom_id\|>|$)/;

/**
 * Best-effort JSON extraction from a blob that should contain one object.
 * Handles trailing junk, code fences, and single quotes.
 */
function parseLooseObject(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  // Python-kwargs style (path="x", n=3): convert to JSON before brace-walking.
  if (/^[a-zA-Z_][\w]*\s*=/.test(text) && !text.startsWith('{')) {
    const converted = text.replace(/([a-zA-Z_][\w]*)\s*=\s*("[^"]*"|'[^']*'|[\w.+-]+)/g, '"$1": $2')
      .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"');
    if (converted.startsWith('{')) text = converted;
  }
  const start = text.indexOf('{');
  if (start < 0) {
    // Kwargs without braces at all: path="package.json"
    const pairs = [...text.matchAll(/([a-zA-Z_][\w]*)\s*=\s*("[^"]*"|'[^']*'|[\w.+-]+)/g)];
    if (pairs.length) {
      const obj = {};
      for (const [, key, rawVal] of pairs) {
        let val = rawVal;
        if (/^".*"$/.test(val)) val = JSON.parse(val);
        else if (/^'.*'$/.test(val)) val = val.slice(1, -1);
        else if (/^-?\d+(\.\d+)?$/.test(val)) val = Number(val);
        else if (/^(true|false)$/.test(val)) val = val === 'true';
        obj[key] = val;
      }
      return obj;
    }
    return null;
  }
  // Walk to the matching close brace (no nested-string-aware parser needed
  // for typical outputs, but tolerate trailing prose after the object).
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') inString = !inString;
    if (inString) continue;
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          try {
            // Single-quote fallback.
            return JSON.parse(text.slice(start, i + 1).replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"'));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

/** Levenshtein distance ≤2 name match, plus prefix/substring heuristics. */
function closestName(candidate, names) {
  if (!candidate) return null;
  const lower = String(candidate).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!lower) return null;
  let best = null;
  let bestScore = Infinity;
  for (const name of names) {
    const target = String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!target) continue;
    let score;
    if (lower === target) score = 0;
    else if (target.startsWith(lower) && lower.length >= Math.max(4, target.length * 0.5)) score = 1;
    else if (target.endsWith(lower) && lower.length >= 5) score = 2;
    else {
      // Word-overlap: 'list_files' vs 'list_project_files' shares the token
      // 'list'; score by shared tokens minus differing ones.
      const a = new Set(lower.match(/[a-z0-9]{3,}/g) ?? []);
      const b = new Set(target.match(/[a-z0-9]{3,}/g) ?? []);
      // Also try camelCase/underscore token split on the ORIGINAL strings.
      const tokensA = new Set(String(candidate).split(/[^A-Za-z0-9]+/).filter(Boolean).map((t) => t.toLowerCase()));
      const tokensB = new Set(name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((t) => t.toLowerCase()));
      let overlap = 0;
      for (const token of tokensA) if (tokensB.has(token)) overlap += 1;
      if (overlap > 0 && overlap === tokensA.size && overlap <= tokensB.size) {
        score = 3; // every name-token the model used exists in the registered tool
      } else if (overlap > 0 && overlap / Math.max(tokensA.size, 1) >= 0.5) {
        score = 4 - overlap / Math.max(tokensA.size, 1);
      } else {
        for (const piece of a) {
          if (b.has(piece)) { score = 5; break; }
        }
      }
      if (score === undefined) continue;
      if (score > 4) continue;
    }
    if (score < bestScore && score <= 2 + 3) {
      bestScore = score;
      best = name;
    }
  }
  return bestScore <= 4 ? best : null;
}

/**
 * Extract normalized tool_calls from arbitrary assistant output.
 * @param content   assistant message text
 * @param validNames registered tool names for fuzzy matching ([] disables fuzz)
 * @returns Array<{ index: number, call: { id, type:'function', function:{name, arguments:string} }, recovered: boolean }>
 */
function recoverToolCallsFromText(content, validNames = []) {
  const calls = [];
  if (!content || typeof content !== 'string') return calls;
  const seenSpans = [];

  const take = (nameRaw, argsRaw) => {
    const parsedArgs = parseLooseObject(typeof argsRaw === 'string' ? argsRaw : JSON.stringify(argsRaw ?? {}));
    let args = {};
    if (parsedArgs && typeof parsedArgs === 'object') {
      // Accept both flat and nested-function shapes.
      if (parsedArgs.function && typeof parsedArgs.function === 'object' && parsedArgs.arguments !== undefined) {
        args = parsedArgs.arguments ?? {};
      } else if (parsedArgs.arguments !== undefined) {
        args = parsedArgs.arguments;
      } else if (parsedArgs.parameters !== undefined) {
        args = parsedArgs.parameters;
      } else {
        args = parsedArgs;
      }
      delete args.function;
    }
    const matched = validNames.includes(nameRaw) ? nameRaw : closestName(nameRaw, validNames);
    calls.push({
      recovered: true,
      originalName: nameRaw,
      call: {
        id: `call_recovered_${calls.length}_${Date.now().toString(36)}`,
        type: 'function',
        function: {
          name: matched ?? nameRaw,
          arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
        },
      },
    });
  };

  // 1. Wrapper-tagged blobs.
  for (const pattern of WRAPPER_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(content)) !== null) {
      const spanStart = match.index;
      seenSpans.push([spanStart, spanStart + match[0].length]);
      const blobText = match[1];
      const obj = parseLooseObject(blobText);
      if (obj?.function && typeof obj.function === 'object') {
        take(obj.function.name ?? obj.name ?? '', obj.function.arguments ?? obj.args ?? {});
      } else if (typeof obj?.function === 'string' && (obj.arguments !== undefined || obj.parameters !== undefined || obj.args !== undefined)) {
        // {"function":"list_files","arguments":{...}} — string function key.
        take(obj.function, obj.arguments ?? obj.parameters ?? obj.args ?? {});
      } else if (obj?.name) {
        take(obj.name, obj.arguments ?? obj.args ?? obj.parameters ?? {});
      } else if (obj) {
        // No name anywhere in the blob; try a name from the surrounding text
        // (e.g. "using list_project_files" immediately before the blob).
        const before = content.slice(Math.max(0, spanStart - 60), spanStart);
        const nameGuess = (before.match(/(?:using|calling|call)\s+([a-zA-Z_][\w.]*)/i) || [])[1]
          ?? (before.match(/([a-zA-Z_][\w]*)\s*\(\s*$/) || [])[1];
        if (nameGuess) take(nameGuess, obj);
      }
    }
  }

  // 2. Llama python-tag style: name({...}) or name(path="x")
  const PYTHON_KWARGS = /(?:<\|python_tag\|>\s*)?([a-zA-Z_][\w.]*)\s*\(([\s\S]*?)\)\s*(?:<\|eom_id\|>|$)/;
  const py = content.match(PYTHON_KWARGS);
  if (py && !calls.length) take(py[1], py[2]);

  // 3. Bare JSON object with a name field, only if nothing found yet and the
  //    whole reply is essentially one JSON object.
  if (!calls.length) {
    const trimmed = content.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const obj = parseLooseObject(trimmed);
      if (obj?.name && (obj.arguments !== undefined || obj.parameters !== undefined)) {
        take(obj.name, obj.arguments ?? obj.parameters ?? {});
      }
    }
  }

  // De-duplicate identical consecutive recoveries.
  const deduped = [];
  const seen = new Set();
  for (const entry of calls) {
    const key = `${entry.call.function.name}:${entry.call.function.arguments}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(entry);
  }
  return deduped.map((entry, index) => ({ index, ...entry }));
}

module.exports = { recoverToolCallsFromText };
