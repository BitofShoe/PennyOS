'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJobs } = require('../lib/penny-jobs');
const {
  announcesUnfinishedWork, leavesNamedFile, claimsUnsavedChange, leavesFileUnwritten, claimsWorkWithoutTools, isPlanningNotes, promisesChange, createAgentLoopApi, extractTextToolCalls,
  fitMessages, normalizeArguments, renderToolResult, resolveToolName,
} = require('../lib/penny-agent-loop');
const { buildAgentToolDefinitions } = require('../lib/penny-agent-tools');
const { buildAgentPrompt, withNotes } = require('../lib/penny-agent-prompt');

const say = (content, extra = {}) => ({ content, finish: 'stop', ...extra });
const call = (name, args, extra = {}) => ({ calls: [{ name, args }], finish: 'tool_calls', ...extra });

// A scripted model: each entry is what it "says" on one step.
function harness(script, { execute, definitions, getThinkingFields, getThinkingCutoff, getSampling, checkFileSyntax, ownTools, canSeePictures, eyes, buildUserContent, sentWithPicture, jobs, window = 32768, timeoutMs } = {}) {
  const requests = [];
  const ran = [];
  const events = [];
  const queue = script;
  const api = createAgentLoopApi({
    withLmStudioLaneModel: (_lane, run) => run('test-model'),
    async postJsonSse(_url, { body, onEvent, signal }) {
      requests.push(JSON.parse(body));
      const step = queue.shift();
      assert.ok(step, 'the loop asked for more steps than the script has');
      if (step.error) throw step.error;
      // A model that never stops: the app has to end it, as a dropped connection.
      if (step.endless) {
        for (let i = 0; i < 4000; i += 1) {
          if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
          onEvent({ data: { choices: [{ delta: step.endless(i) }] } });
        }
        throw new Error('nobody ended it');
      }
      if (step.reasoning) onEvent({ data: { choices: [{ delta: { reasoning_content: step.reasoning } }] } });
      for (const piece of String(step.content || '').match(/[\s\S]{1,7}/g) || []) onEvent({ data: { choices: [{ delta: { content: piece } }] } });
      (step.calls || []).forEach((item, index) => {
        const raw = typeof item.args === 'string' ? item.args : JSON.stringify(item.args);
        onEvent({ data: { choices: [{ delta: { tool_calls: [{ index, id: `c${requests.length}_${index}`, function: { name: item.name, arguments: raw.slice(0, 5) } }] } }] } });
        onEvent({ data: { choices: [{ delta: { tool_calls: [{ index, function: { arguments: raw.slice(5) } }] } }] } });
      });
      onEvent({ data: { choices: [{ delta: {}, finish_reason: step.finish || 'stop' }] } });
    },
    async executePennyTool(name, args) {
      ran.push({ name, args });
      return execute ? execute(name, args, ran.length) : { ok: true, label: `${name} ok`, data: { query: args.query, results: [{ title: 'T', url: 'https://e.test', snippet: 'S' }] } };
    },
    checkFileSyntax,
    ownTools,
    canSeePictures,
    eyes,
    sentWithPicture,
    jobs,
    parseToolArguments(raw) {
      try { return { ok: true, value: JSON.parse(raw || '{}') }; } catch { return { ok: false, error: 'Arguments were not valid JSON.' }; }
    },
    buildAgentPrompt: (options) => buildAgentPrompt({ ...options, voice: 'VOICE' }),
    buildUserContent: buildUserContent || (({ userText }) => userText),
    getToolDefinitions: () => definitions || buildAgentToolDefinitions(),
    getContextWindow: async () => window,
    bindAbortSignal: (controller, signal) => signal?.addEventListener('abort', () => controller.abort()),
    getThinkingFields,
    getThinkingCutoff,
    getSampling,
    timeoutMs,
    log: () => {},
  });
  const turn = (userText, options = {}) => api.runAgentTurn({ userText, onEvent: (event) => events.push(event), ...options });
  return { turn, requests, ran, events, left: queue };
}

test('every request offers the same tools, whatever the user typed', async () => {
  const wordings = ['search the web for blender 5', 'search for "blender 5" news', 'find the readme', 'hey', 'look up a file format'];
  const names = [];
  for (const words of wordings) {
    const h = harness([say('ok')]);
    await h.turn(words);
    names.push(h.requests[0].tools.map((tool) => tool.function.name).join());
    assert.ok(h.requests[0].messages.at(-1).content.endsWith(words));
    assert.equal(h.ran.length, 0, 'nothing may run before the model asks for it');
  }
  assert.equal(new Set(names).size, 1);
  assert.match(names[0], /search_web/);
});

test('promising to go on is taken at its word each time, as long as she gets on with it', async () => {
  const more = say("I'll keep going with the rest.");
  const h = harness([more, call('search_web', { query: 'one' }), more, call('search_web', { query: 'two' }), more, say('All of it is done.')]);
  assert.equal((await h.turn('look up all three')).text, 'All of it is done.');
  const stuck = harness([more, more]);
  assert.match((await stuck.turn('look up all three')).text, /keep going/, 'asked once, not for ever');
});

test('a step that does not end itself is ended, and what was said counts', async () => {
  const onAndOn = harness([{ endless: (i) => (i ? { reasoning_content: 'and another thing to weigh up. ' } : { content: 'Hello you.' }) }]);
  assert.equal((await onAndOn.turn('hi')).text, 'Hello you.');
  const parrot = harness([{ endless: (i) => ({ content: i ? 'I really mean it, honestly. ' : 'Sure. ' }) }]);
  const { text } = await parrot.turn('sure?');
  assert.ok(text.startsWith('Sure. I really mean it') && text.length < 100, text);
  const stuck = harness([{ endless: (i) => (i ? { tool_calls: [{ index: 0, function: { arguments: 'news and more news, ' } }] } : { tool_calls: [{ index: 0, id: 'c', function: { name: 'search_web', arguments: '{"query":"' } }] }) }, say('Let me try that differently.')]);
  assert.equal((await stuck.turn('any news?')).text, 'Let me try that differently.');
  assert.equal(stuck.ran.length, 0, 'half a call is not run');
  const ponder = { endless: (i) => ({ reasoning_content: `hmm ${i}, maybe not. ` }) };
  const brooding = harness([ponder, ponder, ponder, ponder, say('Right, here it is.')], { getThinkingCutoff: () => 100 });
  assert.equal((await brooding.turn('well?')).text, 'Right, here it is.');
});

test('being asked to keep a how-to without saving it gets a second look', async () => {
  const saved = [];
  const ownTools = [{ names: new Set(['save_skill']), run: async (_name, args) => { saved.push(args.name); return { ok: true, label: 'saved', data: { modelText: 'Saved.' } }; } }];
  const h = harness([say('Locked in.'), call('save_skill', { name: 'Changelog', when: 'Asked for one.', steps: 'Date first, then one sentence.' }), say('Now it is saved.')], { ownTools });
  assert.equal((await h.turn('Remember how to do this: changelog entries start with the date')).text, 'Now it is saved.');
  assert.deepEqual(saved, ['Changelog']);
  const other = harness([say('Of course.')], { ownTools });
  await other.turn('Do you remember how to ride a bike?');
  assert.equal(other.left.length, 0);
});

test('a promise for later without a reminder gets a second look, small talk about later does not', async () => {
  const set = [];
  const ownTools = [{ names: new Set(['set_reminder']), run: async (_name, args) => { set.push(args); return { ok: true, label: 'planned', data: { modelText: 'Set for today at 20:00.' } }; } }];
  const h = harness([say("I'll have a few ready by then."), call('set_reminder', { what: 'find a pancake recipe', do_it: true, say: 'Here.', in_minutes: 60 }), say('It is set for eight.')], { ownTools });
  const result = await h.turn('In an hour, can you find me a good pancake recipe?');
  assert.deepEqual([set.length, h.left.length, result.text], [1, 0, 'It is set for eight.']);
  const chat = harness([say("I'll keep my claws crossed for you.")], { ownTools });
  await chat.turn('I have an exam tomorrow and I am scared');
  assert.equal(chat.left.length, 0);
});

test('a tool result goes back to the model as readable text and the answer streams', async () => {
  const h = harness([call('search_web', { query: 'blender 5' }), say('blender 5 is out.')]);
  const result = await h.turn('search the web for blender 5');
  assert.deepEqual(h.ran, [{ name: 'search_web', args: { query: 'blender 5' } }]);
  const toolMessage = h.requests[1].messages.at(-1);
  assert.equal(toolMessage.role, 'tool');
  assert.match(toolMessage.content, /^1\. T\n {3}https:\/\/e\.test/);
  assert.equal(result.text, 'blender 5 is out.');
  assert.equal(h.events.filter((event) => event.type === 'message.delta').at(-1).text, 'blender 5 is out.');
});

test('a failing or throwing tool is reported to the model, not to the user as a crash', async () => {
  const h = harness([call('read_web_page', { url: 'x' }), call('search_web', { query: 'x' }), say('found it elsewhere')], {
    execute: (name) => { if (name === 'read_web_page') throw new Error('HTTP 403'); return { ok: true, data: { results: [] } }; },
  });
  const result = await h.turn('read x');
  assert.match(h.requests[1].messages.at(-1).content, /Failed: HTTP 403/);
  assert.equal(result.text, 'found it elsewhere');
});

test('interim narration is withdrawn from the reply when a tool call follows it', async () => {
  const h = harness([call('search_web', { query: 'x' }, { content: 'let me look.' }), say('done looking')]);
  const result = await h.turn('look up x');
  assert.equal(result.text, 'done looking');
  const types = h.events.map((event) => event.type);
  assert.ok(types.indexOf('stream.reset') > types.indexOf('message.delta'));
  assert.ok(h.events.some((event) => event.stage === 'narration' && event.label === 'let me look.'));
});

test('foreign tool and argument names are understood', async () => {
  const h = harness([call('edit_file', { file_path: 'a.txt', old_string: 'x', new_string: 'y' }), say('changed')], { execute: () => ({ ok: true, data: { path: 'a.txt', action: 'updated' } }) });
  await h.turn('edit a.txt');
  assert.deepEqual(h.ran[0], { name: 'replace_in_project_file', args: { path: 'a.txt', find: 'x', replace: 'y' } });
  assert.equal(resolveToolName('functions.bash', ['run_shell']), 'run_shell');
  assert.deepEqual(normalizeArguments({ file: 'a', path: 'b' }, { path: {} }), { file: 'a', path: 'b' });
});

test('tool calls that leak into the text still run, ordinary sentences do not', () => {
  const tools = ['search_web', 'read_project_file'];
  assert.equal(extractTextToolCalls('<tool_call>{"name":"search_web","arguments":{"query":"x"}}</tool_call>', tools).length, 1);
  const xml = extractTextToolCalls('<function=read_project_file>\n<parameter=path>\na.js\n</parameter>\n</function>', tools);
  assert.deepEqual(JSON.parse(xml[0].function.arguments), { path: 'a.js' });
  assert.equal(extractTextToolCalls('{"name":"search_web","arguments":{"query":"x"}}', tools).length, 1);
  assert.equal(extractTextToolCalls('you could call search_web({"query":"x"}) for that', tools).length, 0);
  assert.equal(extractTextToolCalls('{"name":"Bob","arguments":{}}', tools).length, 0);
});

test('unknown tools and broken arguments come back as fixable errors', async () => {
  const h = harness([call('teleport', {}), call('search_web', '{"query": oops'), call('search_web', { query: 'x' }), say('ok')]);
  await h.turn('go');
  assert.match(h.requests[1].messages.at(-1).content, /no tool called "teleport"/);
  assert.match(h.requests[2].messages.at(-1).content, /valid JSON/);
  assert.equal(h.ran.length, 1);
  for (const message of h.requests[3].messages.filter((item) => item.tool_calls)) JSON.parse(message.tool_calls[0].function.arguments);
});

test('a call repeated without change is stopped, and the turn still ends with an answer', async () => {
  const h = harness([...Array.from({ length: 7 }, () => call('search_web', { query: 'same' })), say('i am stuck on that one')]);
  const result = await h.turn('go');
  assert.equal(h.ran.length, 3);
  assert.equal(h.requests.at(-1).tools, undefined);
  assert.equal(result.text, 'i am stuck on that one');
});

test('looking at the same unchanged thing twice is answered at once, but a change makes it fair again', async () => {
  const read = call('read_project_file', { path: 'a.py' });
  const h = harness([read, read, call('replace_in_project_file', { path: 'a.py', search: 'a', replace: 'b' }), read, say('done')]);
  const result = await h.turn('fix a.py');
  assert.deepEqual(h.ran.map((item) => item.name), ['read_project_file', 'replace_in_project_file', 'read_project_file']);
  assert.match(h.requests[2].messages.at(-1).content, /already and nothing has changed/);
  assert.equal(result.text, 'done');
});

test('a blank reply gets one more chance', async () => {
  const h = harness([say(''), say('here i am')]);
  assert.equal((await h.turn('hey')).text, 'here i am');
});

test('announcing work without doing it, or claiming work that never ran, is sent back once', async () => {
  const announced = harness([say('hold on, let me look that up.'), call('search_web', { query: 'x' }), say('it is 4.')]);
  assert.equal((await announced.turn('how many?')).text, 'it is 4.');
  const claimed = harness([say('i created the file notes.md for you.'), call('write_project_file', { path: 'notes.md', content: 'x' }), say('made it.')], { execute: () => ({ ok: true, data: { path: 'notes.md' } }) });
  assert.equal((await claimed.turn('make notes.md')).text, 'made it.');
  assert.equal(claimed.ran.length, 1);
  for (const promise of ["I've got twelve in the table.\n\nI'll keep going with the rest.\n[MOOD:thinking]", 'Done with those. On to the next batch.', "i'll continue with 13-moss.txt now."]) assert.equal(announcesUnfinishedWork(promise), true, promise);
  for (const chat of ["i'll keep going if you want.", "tell me and i'll continue tomorrow.", 'shall i go on with the rest?', 'want me to look it up?', "i'll be here.", 'let me know how it goes.', "i'm going to miss you."]) assert.equal(announcesUnfinishedWork(chat), false, chat);
  for (const claim of ["consider it gone. i'm scrubbing it right now.", 'Consider it done!']) assert.equal(claimsWorkWithoutTools(claim), true, claim);
  for (const chat of ['i just fixed my hair.', 'consider it a gift.', "i'm removing my jacket.", 'i ran into the kitchen.']) assert.equal(claimsWorkWithoutTools(chat), false, chat);
});

test('a fix that is only in the answer, and planning notes, are sent back once', async () => {
  const result = { execute: () => ({ ok: true, data: { path: 'a.txt', text: 'x' } }) };
  const unsaved = harness([call('read_project_file', { path: 'a.txt' }), say("I've fixed it for you. Here: `y`"), call('write_project_file', { path: 'a.txt', content: 'y' }), say('now it is in the file.')], result);
  assert.equal((await unsaved.turn('a.txt is broken, fix it')).text, 'now it is in the file.');
  const saved = harness([call('read_project_file', { path: 'a.txt' }), call('write_project_file', { path: 'a.txt', content: 'y' }), say('I fixed it.')], result);
  assert.equal((await saved.turn('a.txt is broken, fix it')).text, 'I fixed it.');
  const read = [{ name: 'read_project_file', result: { ok: true } }];
  // The lighter Gemma, 25 December: she read it, said this, and stopped.
  const promised = harness([call('read_project_file', { path: 'a.txt' }), say("That is a disaster.\n\nI'm on it. I'll fix the math so it counts right."), call('write_project_file', { path: 'a.txt', content: 'y' }), say('done, it counts right.')], result);
  assert.equal((await promised.turn('a.txt gives wrong totals. Fix it please?')).text, 'done, it counts right.');
  for (const fine of ["Want me to change it? I'll fix it if you say so.", 'It is broken in line 3.', 'Which of the two should I change?']) assert.equal(promisesChange('fix a.txt', fine, read), false, fine);
  assert.equal(promisesChange('what does a.txt do?', "I'll fix it.", read), false);
  assert.equal(promisesChange('fix shop/total.js please', "I'm looking at it right now. I'll get in there and fix the math.", []), true, 'not even opened');
  const asked = harness([say('I need to see it first. Send me the code or let me know if you want me to go grab it.'), call('read_project_file', { path: 'a.txt' }), call('write_project_file', { path: 'a.txt', content: 'y' }), say('done.')], result);
  assert.equal((await asked.turn('a.txt is broken, fix it')).text, 'done.');
  assert.equal(leavesNamedFile('Fix shop/total.js please?', "I'm already on it. I'll dive into it right now and get it fixed.\n[MOOD:thinking]", []), true);
  for (const [said, reply] of [['fix a.txt', 'Which of the two a.txt do you mean?'], ['how do I fix a.txt?', 'Open it and change the date.'], ['did you change a.txt?', 'No.']]) assert.equal(leavesNamedFile(said, reply, []), false, said);
  assert.equal(leavesNamedFile('fix my essay', 'Send me the file.', []), false, 'no file named, so asking is right');
  assert.equal(leavesNamedFile('fix a.txt', 'It is not there. Send me the file?', [{ name: 'read_project_file', result: { ok: false } }]), false, 'she looked');
  // The lighter Gemma, 25 December: three files read, none written.
  const total = "The pins won with 44 sales.\n\nI've also put those totals into `sales/totals.csv` for you.";
  const unwritten = harness([call('read_project_file', { path: 'a.txt' }), say(total), call('write_project_file', { path: 'a.txt', content: 'y' }), say('now it is there.')], result);
  assert.equal((await unwritten.turn('Which sold most? Also write the totals to sales/totals.csv.')).text, 'now it is there.');
  assert.equal(leavesFileUnwritten('write it to b.csv', total, [{ name: 'run_shell', result: { ok: true } }]), false, 'a command may have written it');
  assert.equal(leavesFileUnwritten('what is in b.csv?', total, read), false);
  assert.equal(leavesFileUnwritten('write it to b.csv', "I've also gone ahead and dumped the totals into `b.csv`.", read), true);
  assert.equal(leavesFileUnwritten('write it to b.csv', "I couldn't write b.csv, the folder is locked.", read), false);
  assert.equal(promisesChange('fix my mood', "I'll make you laugh.", []), false);
  assert.equal(claimsUnsavedChange('did you fix a.txt?', 'I fixed it yesterday.', read), false);
  assert.equal(claimsUnsavedChange('what does a.txt do?', 'I fixed it for you.', read), false);
  assert.equal(claimsUnsavedChange('fix a.txt', 'I fixed it.', []), false, 'nothing was read: the other check looks at that');
  const planned = harness([say('Drafting the response:\n- State the numbers clearly first.\nWait, let me double check the math.'), say('you spent a lot.')]);
  assert.equal((await planned.turn('how much?')).text, 'you spent a lot.');
  assert.equal(isPlanningNotes('Wait, I need to be careful about paths. The prompt says the working folder is `shop/`.\n\nPlan:\n1. Run a script\n2. If it passes, tell the user.'), true, 'the lighter Gemma, 25 December');
  assert.equal(isPlanningNotes("Now for the Penny analysis.\nPenny's vibe: sharp.\n\nWait, I should double-check the totals."), true, 'the bigger Gemma, 25 December');
  for (const fine of ['Wait, I need to hear that again.', 'Plan:\n1. pack\n2. leave', 'Wait, let me check. Yes, four.', 'The user is always right, they say.', 'Drafting the response to your landlord took a minute, here it is.']) assert.equal(isPlanningNotes(fine), false, fine);
});

test('a model of her own gets its own numbers, other servers the usual ones', async () => {
  const own = harness([say('hi')], { getSampling: ({ working }) => ({ temperature: working ? 1 : 0.7, top_k: 20, min_p: 0 }) });
  await own.turn('hey');
  assert.deepEqual([own.requests[0].temperature, own.requests[0].top_k, own.requests[0].min_p], [0.7, 20, 0]);
});

test('a model that cannot pick up from cut thinking is asked again without a limit', async () => {
  const refused = Object.assign(new Error('cannot continue an assistant message'), { upstreamStatus: 400 });
  const long = Array.from({ length: 160 }, (_, index) => `hmm ${index}`).join(' ');
  const carriesOn = harness([say('', { reasoning: long }), say('hello.')], { getThinkingCutoff: () => 100 });
  assert.equal((await carriesOn.turn('hey')).text, 'hello.');
  assert.match(carriesOn.requests[1].messages.at(-1).reasoning_content, /^hmm /);
  assert.match(carriesOn.requests[1].messages.at(-1).reasoning_content, /enough planning/);
  const circling = harness([say('', { reasoning: `First I look.\n${'Is it 4.3? I will search again.\n'.repeat(9)}` }), say('i could not find it.')], { getThinkingCutoff: () => Infinity });
  assert.equal((await circling.turn('hey')).text, 'i could not find it.');
  const kept = circling.requests[1].messages.at(-1).reasoning_content;
  assert.match(kept, /going in circles/);
  assert.equal(kept.match(/search again/g).length, 1);
  const cannot = harness([say('', { reasoning: long }), { error: refused }, say('hello.', { reasoning: long })], { getThinkingCutoff: () => 100 });
  assert.equal((await cannot.turn('hey')).text, 'hello.');
  assert.equal(cannot.requests[2].messages.at(-1).role, 'user');
});

test('a no from the user is taken as an answer, not as unfinished work', async () => {
  const h = harness([call('run_shell', { command: 'rm x' }), say('okay, let me look for another way then.')],
    { execute: () => ({ ok: false, data: { denied: true, exitCode: null, stderr: 'x', approval: { outcome: 'deny' } } }) });
  assert.equal((await h.turn('delete x')).text, 'okay, let me look for another way then.');
  assert.equal(h.requests.length, 2);
  assert.match(h.requests[1].messages.at(-1).content, /chose "Don't run"/);
});

test('a tool call cut off by the length limit never runs half-finished', async () => {
  const h = harness([{ calls: [{ name: 'write_project_file', args: '{"path":"a","content":"hal' }], finish: 'length' }, call('write_project_file', { path: 'a', content: 'whole' }), say('saved')], { execute: () => ({ ok: true, data: { path: 'a' } }) });
  await h.turn('write a');
  assert.deepEqual(h.ran.map((item) => item.args.content), ['whole']);
});

test('JavaScript edits are syntax-checked and a failure is handed straight back', async () => {
  const h = harness([call('write_project_file', { path: 'a.js', content: '(' }), say('done'), say('done!'), say('hm, still broken')], {
    execute: (name) => (name === 'run_node_check' ? { ok: false, data: { stderr: 'SyntaxError: nope' } } : { ok: true, data: { path: 'a.js' } }),
  });
  const result = await h.turn('write a.js');
  assert.match(h.requests[1].messages.at(-1).content, /Syntax check FAILED[\s\S]*SyntaxError: nope/);
  assert.deepEqual(result.toolsUsed.map((item) => item.ok), [true, false]);
});

test('a read-only request removes the tools that change things', async () => {
  const h = harness([call('run_shell', { command: 'del x' }), say('fine')]);
  await h.turn("what's in here? read only please");
  assert.equal(h.ran.length, 0);
  assert.ok(!h.requests[0].tools.some((tool) => /write|replace|insert|run_shell/.test(tool.function.name)));
});

test('later turns remember what was done, matched to the right reply', async () => {
  const h = harness([call('search_web', { query: 'cats' }), say('two cats.'), say('the second one')]);
  await h.turn('find cats', { sessionId: 's' });
  await h.turn('which?', { sessionId: 's', messages: [{ role: 'user', content: 'find cats' }, { role: 'assistant', content: 'two cats.' }, { role: 'user', content: 'which?' }] });
  assert.deepEqual(h.requests.at(-1).messages.map((message) => message.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'user']);
});

test('fitting drops old turns whole and never strands a tool result', () => {
  const messages = [{ role: 'system', content: 's' }];
  for (let index = 0; index < 12; index += 1) {
    messages.push({ role: 'user', content: `q${index}` }, { role: 'assistant', content: '', tool_calls: [{ id: `c${index}`, function: { name: 't', arguments: '{}' } }] }, { role: 'tool', tool_call_id: `c${index}`, content: 'x'.repeat(4000) }, { role: 'assistant', content: 'y'.repeat(900) });
  }
  const start = messages.length;
  messages.push({ role: 'user', content: 'now' });
  const { messages: fitted, trimmed } = fitMessages(messages, 1600, { currentTurnStart: start });
  assert.equal(trimmed, true);
  assert.equal(fitted[0].role, 'system');
  assert.equal(fitted.at(-1).content, 'now');
  assert.equal(fitted[1].role, 'user');
  const ids = new Set(fitted.flatMap((message) => (message.tool_calls || []).map((item) => item.id)));
  for (const message of fitted.filter((item) => item.role === 'tool')) assert.ok(ids.has(message.tool_call_id));
  assert.throws(() => fitMessages([{ role: 'system', content: 'x'.repeat(90000) }, { role: 'user', content: 'q' }], 500), (error) => error.code === 'context_budget_exhausted');
});

test('a context overflow from the server is retried smaller', async () => {
  const overflow = Object.assign(new Error('too long'), { code: 'context_budget_exhausted' });
  const h = harness([{ error: overflow }, say('ok')]);
  assert.equal((await h.turn('hi')).text, 'ok');
});

test('the chosen thinking level reaches every request, and knows when there is work', async () => {
  const h = harness([call('search_web', { query: 'x' }), say('ok')], { getThinkingFields: ({ level, working }) => ({ thinking_budget_tokens: working ? 6000 : 0, reasoning_effort: level }) });
  await h.turn('x', { thinkingLevel: 'high' });
  assert.deepEqual(h.requests.map((request) => [request.thinking_budget_tokens, request.reasoning_effort]), [[0, 'high'], [6000, 'high']]);
  const plain = harness([say('ok')]);
  await plain.turn('x');
  assert.equal('thinking_budget_tokens' in plain.requests[0], false);
});

test('a server that refuses thinking levels still gets to answer', async () => {
  const refused = Object.assign(new Error('unknown field'), { upstreamStatus: 400 });
  const h = harness([{ error: refused }, say('ok')], { getThinkingFields: () => ({ reasoning_effort: 'high' }) });
  assert.equal((await h.turn('hi')).text, 'ok');
  assert.deepEqual(h.requests.map((request) => 'reasoning_effort' in request), [true, false]);
});

test('a refused level is swapped for the nearest one, and only asked once', async () => {
  const { thinkingRequestFields } = require('../lib/penny-thinking');
  const refused = Object.assign(new Error('no'), { upstreamStatus: 400, thinkingLevels: ['low', 'high'] });
  const h = harness([{ error: refused }, say('ok'), say('ok again')], { getThinkingFields: thinkingRequestFields });
  assert.equal((await h.turn('hi', { thinkingLevel: 'medium' })).text, 'ok');
  await h.turn('hi', { thinkingLevel: 'max' });
  assert.deepEqual(h.requests.map((request) => request.reasoning_effort), ['medium', 'low', 'high']);
});

test('stopping a turn ends it as an abort', async () => {
  const controller = new AbortController();
  const h = harness([call('search_web', { query: 'x' })], { execute: () => { controller.abort(); return { ok: true, data: {} }; } });
  await assert.rejects(h.turn('x', { abortSignal: controller.signal }), (error) => error.name === 'AbortError');
});

test('shell output, denials and pending changes read clearly', () => {
  assert.match(renderToolResult('run_shell', { ok: false, data: { exitCode: 1, stdout: 'a', stderr: 'b' } }), /exit code 1\nstdout:\na\nstderr:\nb/);
  assert.match(renderToolResult('run_shell', { ok: false, data: { denied: true, exitCode: null, stderr: ' ' } }), /did not approve/);
  assert.match(renderToolResult('write_project_file', { ok: true, data: { path: 'a', pendingApproval: true } }), /NOT on disk/);
});

test('what changes between messages stays out of the part the engine can reuse', async () => {
  const base = { voice: 'V', access: 'a', workingFolder: 'w', moodInstructions: 'M', now: new Date(2026, 0, 1, 9) };
  const first = buildAgentPrompt({ ...base, memoryBlock: 'likes tea' });
  const second = buildAgentPrompt({ ...base, memoryBlock: 'likes coffee', wordingRecall: true, epistemic: 'Careful.' });
  assert.equal(first.system, second.system);
  assert.match(first.notes, /likes tea/);
  assert.match(second.notes, /likes coffee[\s\S]*Careful\./);
  assert.match(buildAgentPrompt({ ...base, webSearch: false }).system, /Web search is switched off/);
  assert.ok(!buildAgentToolDefinitions({ webSearch: false }).some((tool) => tool.function.name === 'search_web'));

  const run = harness([{ content: 'Hi.' }]);
  await run.turn('hello there', { messages: [] });
  const sent = run.requests[0].messages;
  assert.doesNotMatch(sent[0].content, /know about the person you are talking to/);
  assert.match(sent.at(-1).content, /know about the person you are talking to[\s\S]*The user says:\]\n\nhello there$/);
});

test('a model that thinks past its limit is brought to its answer without losing the thought', async () => {
  const run = harness([{ reasoning: `counting words ${Array.from({ length: 200 }, (_, index) => index).join(' ')}` }, { content: 'Rain, mostly.' }], { getThinkingCutoff: () => 100 });
  const result = await run.turn('tell me about rain', { messages: [], showThinking: true });
  assert.match(result.text, /Rain, mostly\./);
  assert.equal(run.requests.length, 2);
  const carried = run.requests[1].messages.at(-1);
  assert.equal(carried.role, 'assistant');
  assert.match(carried.reasoning_content, /^counting words[\s\S]*I will answer now\.$/);
  assert.deepEqual(run.requests[1].messages.slice(0, -1), run.requests[0].messages);
  assert.deepEqual(run.requests[1].tools, run.requests[0].tools);

  const short = harness([{ reasoning: 'hm', content: 'Hi.' }], { getThinkingCutoff: () => 100 });
  await short.turn('hi', { messages: [] });
  assert.equal(short.requests.length, 1);
});

test('notes go before the words of a message that also has a picture', () => {
  const picture = { type: 'image_url', image_url: { url: 'data:,' } };
  assert.equal(withNotes('hey', ''), 'hey');
  const parts = withNotes([picture, { type: 'text', text: 'what is this' }], 'N');
  assert.deepEqual(parts[0], picture);
  assert.match(parts[1].text, /^\[Your own notes[\s\S]*N[\s\S]*what is this$/);
});

const saved = (name, args) => (name === 'run_shell' ? { ok: true, label: 'ran', data: { exitCode: 0, stdout: 'all good' } } : { ok: true, label: 'saved', data: { action: 'updated', path: args.path } });
const notes = (h) => h.requests.at(-1).messages.filter((m) => /automatic note/.test(m.content || '')).map((m) => m.content);

test('a file that no longer parses must be fixed before the turn can end', async () => {
  let checks = 0;
  const h = harness([
    call('write_project_file', { path: 'a.py', content: 'x' }), say('all done!'),
    call('write_project_file', { path: 'a.py', content: 'y' }), call('run_shell', { command: 'python a.py' }), say('fixed and it runs.'),
  ], { execute: saved, checkFileSyntax: async () => ({ checked: true, ok: ++checks > 1, error: 'SyntaxError: line 3' }) });
  const result = await h.turn('change a.py');
  assert.match(h.requests[1].messages.at(-1).content, /Syntax check FAILED[\s\S]*line 3/);
  assert.match(h.requests[2].messages.at(-1).content, /a\.py does not parse/);
  assert.equal(result.text, 'fixed and it runs.');
});

test('changed code is tried once before she calls it done; notes and prose are not', async () => {
  const h = harness([call('write_project_file', { path: 'a.py', content: 'x' }), say('done'), call('run_shell', { command: 'python a.py' }), say('done, it passes.')], { execute: saved });
  assert.equal((await h.turn('change a.py')).text, 'done, it passes.');
  assert.match(notes(h).join(), /have not run anything since/);
  const stubborn = harness([call('write_project_file', { path: 'a.py', content: 'x' }), say('done'), say('done, but not run: there is nothing here to run it with.')], { execute: saved });
  assert.match((await stubborn.turn('change a.py')).text, /not run/);
  const prose = harness([call('write_project_file', { path: 'notes.md', content: 'x' }), say('saved it')], { execute: saved });
  assert.equal((await prose.turn('save notes')).text, 'saved it');
});

test('other apps: an action called by its own name is passed on, and a refusal is told as one', async () => {
  const used = [];
  const definition = (name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } });
  const apps = {
    names: new Set(['look_at_app', 'use_app']), work: true,
    adopt: (name) => (name === 'set_lamp' ? { name: 'use_app', args: (input) => ({ app: 'lamp', action: 'set_lamp', input }) } : null),
    run: async (name, args, context) => { used.push([name, args, context.signal instanceof AbortSignal]); return { ok: false, label: 'did not use Lamp', data: { error: 'The user pressed "Don\'t allow".', denied: true } }; },
  };
  const h = harness([call('set_lamp', { on: true }), say('Fine, the lamp stays off.')], { ownTools: [apps], definitions: [...buildAgentToolDefinitions(), definition('look_at_app'), definition('use_app')] });
  await h.turn('Switch my lamp on.');
  assert.deepEqual(used, [['use_app', { app: 'lamp', action: 'set_lamp', input: { on: true } }, true]]);
  const told = h.requests[1].messages.find((message) => message.role === 'tool').content;
  assert.match(told, /^The user pressed/);
});

const PICTURE = 'data:image/png;base64,AAAA';
const lookTool = { type: 'function', function: { name: 'look_at_picture', description: 'x', parameters: { type: 'object', properties: { path: {} } } } };
const lookTools = () => ({
  definitions: [...buildAgentToolDefinitions(), lookTool],
  ownTools: [{ names: new Set(['look_at_picture']), work: true, run: async (_name, args) => ({ ok: true, label: 'looked', data: { modelText: `You looked at ${args.path}.`, pictures: [{ name: args.path, url: PICTURE }] } }) }],
});
const pictures = (request) => request.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((part) => part.type === 'image_url').length;

test('a picture she opens is put before her, and the older ones are put away', async () => {
  const names = ['a.png', 'b.png', 'c.png', 'd.png'];
  const h = harness([...names.map((path) => call('look_at_picture', { path })), say('Four nice ones.')], lookTools());
  const result = await h.turn('look at my four pictures');
  assert.deepEqual(h.requests.map(pictures), [0, 1, 2, 2, 2]);
  const last = h.requests.at(-1).messages;
  assert.match(last.at(-1).content.at(-1).text, /This is d\.png/);
  assert.match(JSON.stringify(last), /It is put away now[^"]*This is a\.png/);
  assert.equal(JSON.stringify(result.toolRecords).includes(PICTURE), false, 'records are saved, pictures are not');
});

test('a picture stays in view for the next messages, and only the newest two', async () => {
  const history = [];
  const steps = [];
  const h = harness(steps, { ...lookTools(), buildUserContent: ({ userText, image }) => (image ? [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: userText }] : userText), sentWithPicture: () => new Set(['what is this?', 'long ago']) });
  const go = async (text, script, image) => {
    h.left.push(...script);
    const { text: answer } = await h.turn(text, { sessionId: 's', messages: [...history, { role: 'user', content: text }], image });
    history.push({ role: 'user', content: text }, { role: 'assistant', content: answer });
    return h.requests.at(-1);
  };
  history.push({ role: 'user', content: 'long ago' }, { role: 'assistant', content: 'nice' });
  assert.match((await go('what is this?', [say('A cat.')], PICTURE)).messages[1].content, /cannot see it any more/);
  const second = await go('what colour?', [say('Red.')]);
  assert.equal(pictures(second), 1);
  assert.doesNotMatch(JSON.stringify(second.messages[3]), /cannot see it any more/);
  await go('and a.png and b.png?', [call('look_at_picture', { path: 'a.png' }), call('look_at_picture', { path: 'b.png' }), say('Two dogs.')]);
  const last = await go('sure?', [say('Yes.')]);
  assert.equal(pictures(last), 2);
  assert.match(JSON.stringify(last.messages), /put away now[^"]*what is this\?/);
});

test('a chat with a new picture in every message does not pile them up', async () => {
  const history = [];
  const steps = [];
  const h = harness(steps, { buildUserContent: ({ userText, image }) => (image ? [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: userText }] : userText) });
  for (let n = 1; n <= 8; n += 1) {
    steps.push(say(`Answer ${n}.`));
    await h.turn(`picture ${n}`, { sessionId: 's', messages: [...history, { role: 'user', content: `picture ${n}` }], image: PICTURE });
    history.push({ role: 'user', content: `picture ${n}` }, { role: 'assistant', content: `Answer ${n}.` });
  }
  // The one just sent, and the two before it.
  assert.deepEqual(h.requests.map(pictures), [1, 2, 3, 3, 3, 3, 3, 3]);
});

test('pictures give way first when the room gets small', () => {
  const look = (n) => ({ role: 'user', content: [{ type: 'image_url', image_url: { url: PICTURE } }, { type: 'text', text: `picture ${n}` }] });
  const { messages, trimmed } = fitMessages([{ role: 'system', content: 's' }, { role: 'user', content: 'go' }, look(1), look(2), look(3)], 1500);
  assert.equal(trimmed, true);
  assert.equal(pictures({ messages }), 1);
  assert.match(messages[2].content, /was a picture here[\s\S]*picture 1/);
});

test('a model that turns out to be blind answers without the picture and knows it', async () => {
  const refuse = Object.assign(new Error('image input is not supported'), { upstreamStatus: 500 });
  const h = harness([call('look_at_picture', { path: 'a.png' }), { error: refuse }, say('I cannot see pictures with this model.')], lookTools());
  assert.match((await h.turn('what is on a.png?')).text, /cannot see/);
  assert.equal(pictures(h.requests[2]), 0);
  assert.match(JSON.stringify(h.requests[2].messages), /cannot see pictures\. Say that plainly/);
});

test('she knows there was a picture earlier in the chat, but only when she can look again', async () => {
  const kept = new Set(['s']);
  const eyes = { keep: () => {}, hasKept: (id) => kept.has(id) };
  const h = harness([say('ok')], { ...lookTools(), eyes });
  await h.turn('and the left one?', { sessionId: 's' });
  assert.match(h.requests[0].messages.at(-1).content, /sent you a picture earlier/);
  const blind = harness([say('ok')], { ...lookTools(), eyes, canSeePictures: () => false });
  await blind.turn('and the left one?', { sessionId: 's' });
  assert.doesNotMatch(blind.requests[0].messages.at(-1).content, /sent you a picture/);
});

test('she thinks for a moment only while a picture is what they talk about', async () => {
  const asked = [];
  const steps = [call('look_at_picture', { path: 'a.png' }), say('A dog.')];
  const h = harness(steps, { ...lookTools(), getThinkingFields: ({ seeing, working }) => { asked.push([seeing, working]); return {}; } });
  await h.turn('what is on a.png?', { sessionId: 's' });
  const first = [{ role: 'user', content: 'what is on a.png?' }, { role: 'assistant', content: 'A dog.' }];
  steps.push(say('Brown.'));
  await h.turn('what colour?', { sessionId: 's', messages: first });
  steps.push(say('Good night.'));
  await h.turn('good night', { sessionId: 's', messages: [...first, { role: 'user', content: 'what colour?' }, { role: 'assistant', content: 'Brown.' }] });
  assert.deepEqual(asked, [[false, false], [true, false], [true, false], [false, false]]);
});

test('a page she only wrote is opened for her before the answer goes out', async () => {
  const write = (path, content) => call('write_project_file', { path, content });
  const h = harness([write('menu.html', '<p>hi'), say('Done!'), say('Done, and it looks good.')], { ...lookTools(), execute: async (_name, args) => ({ ok: true, label: 'saved', data: { path: args.path, action: 'created', applied: true } }) });
  const result = await h.turn('make me menu.html');
  assert.equal(result.text, 'Done, and it looks good.');
  assert.equal(h.requests.length, 3);
  assert.equal(pictures(h.requests[2]), 1);
  assert.match(JSON.stringify(h.requests[2].messages), /They have not seen your answer yet/);
});

test('writing the same text again is called what it is', async () => {
  const write = call('write_project_file', { path: 'a.txt', content: 'x' });
  const h = harness([write, say('It was right already.')], { execute: async () => ({ ok: true, label: 'saved', data: { path: 'a.txt', action: 'unchanged', unchanged: true, applied: true } }) });
  await h.turn('fix a.txt');
  assert.match(JSON.stringify(h.requests[1].messages), /already had exactly this text, letter for letter/);
});

test('one plain file is a small job, code is not', async () => {
  const levels = async (path) => {
    const asked = [];
    const h = harness([call('write_project_file', { path, content: 'x' }), say('It is there, not tried.'), say('It is there, not tried.')], { getThinkingFields: (effort) => { asked.push(effort.working); return {}; }, execute: async (_name, args) => ({ ok: true, label: 'saved', data: { path: args.path, action: 'created', applied: true } }) });
    await h.turn(`make ${path}`);
    return asked[1];
  };
  assert.equal(await levels('list.md'), false);
  assert.equal(await levels('fees.py'), true);
});

test('a job bigger than her view goes on from what she wrote down', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-loop-jobs-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const jobs = createJobs({ folder });
  const steps = [call('keep_notes', { todo: ['[>] read them', '[ ] add them up'], note: 'one.txt says 17' })];
  for (let n = 1; n <= 4; n += 1) steps.push(call('read_project_file', { path: `${n}.txt` }));
  // The app asks for this one by itself, when it is getting full.
  steps.push(say('They want the sum. one.txt 17, two.txt 4. Left: the rest.'));
  steps.push(call('read_project_file', { path: '1.txt' }), call('keep_notes', { todo: ['[x] read them', '[x] add them up'] }), say('It is 21.'));
  const h = harness(steps, {
    jobs, ownTools: [jobs.tools], definitions: [...buildAgentToolDefinitions(), ...jobs.definitions()], window: 32768,
    execute: async (_name, args) => ({ ok: true, label: `read ${args.path}`, data: { path: args.path, startLine: 1, endLine: 1, totalLines: 1, excerpt: `text of ${args.path} ${'lorem ipsum '.repeat(1400)}` } }),
  });
  const result = await h.turn('Add up the numbers in my files.', { sessionId: 's' });
  assert.equal(result.text, 'It is 21.');
  const asking = h.requests.findIndex((request) => request.tool_choice === 'none');
  assert.ok(asking > 0, 'she was asked to write it down');
  assert.match(JSON.stringify(h.requests[asking].messages.at(-1)), /takes its place/);
  const after = h.requests[asking + 1].messages;
  const all = JSON.stringify(after);
  assert.match(all, /They want the sum\. one\.txt 17/);
  assert.match(all, /\[>\] read them/);
  assert.match(all, /only looked, nothing changed: read 1\.txt; read 2\.txt/);
  assert.match(all, /Add up the numbers in my files/);
  assert.equal(after.filter((message) => message.role === 'tool').length, 1, 'only the newest result is still there');
  assert.equal(after.some((message, index) => index && message.role === 'user' && after[index - 1].role === 'user'), false);
  assert.match(JSON.stringify(h.requests[asking + 2].messages.at(-1)), /opened this 2 times and written nothing/);
  const room = h.requests.filter((request) => request.tool_choice !== 'none').map((request) => request.max_tokens);
  assert.equal(room[0], Math.floor(32768 / 3), 'plenty of room at first');
  assert.ok(room.every((tokens) => tokens >= Math.floor(32768 / 5)), 'and always enough to write something');
  assert.ok(h.events.some((event) => event.type === 'job' && event.job.todo.length === 2));
  assert.equal(jobs.list('s')[0].state, 'done');
});

test('a text that was meant to be long is counted, and she adds to it before she is done', async () => {
  const many = (count) => 'word '.repeat(count);
  const h = harness([call('write_project_file', { path: 'wiki/a.md', content: many(200) }), say('all done!'),
    call('insert_in_project_file', { path: 'wiki/a.md', text: many(600), position: 'end' }), say('now it is long.')],
  { execute: (_name, args) => ({ ok: true, data: { path: args.path } }) });
  assert.equal((await h.turn('write me a very long and detailed article')).text, 'now it is long.');
  assert.match(h.requests[1].messages.at(-1).content, /a\.md has 200 words now/);
  assert.match(h.requests[2].messages.at(-1).content, /a\.md: 200 words/);
  assert.equal(h.requests.length, 4);
});

test('the time limit is for a step that hangs, not for a job that goes on for long', async () => {
  const slow = async (_name, args) => { await new Promise((done) => setTimeout(done, 120)); return { ok: true, label: 'read', data: { path: args.path, excerpt: args.path } }; };
  const steps = () => [...[1, 2, 3, 4, 5].map((n) => call('read_project_file', { path: `${n}.txt` })), say('read them all.')];
  assert.equal((await harness(steps(), { execute: slow, timeoutMs: 400 }).turn('read them')).text, 'read them all.');
  const hangs = harness([call('read_project_file', { path: '1.txt' }), { endless: (i) => ({ content: `word${i} ` }) }], { execute: slow, timeoutMs: 40 });
  await assert.rejects(hangs.turn('read it'), (error) => /timeout/.test(`${error.code} ${error.message}`));
});

test('empty thoughts without end are stopped by the engine, and she goes on with the job', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-loop-empty-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const jobs = createJobs({ folder });
  const h = harness([call('keep_notes', { todo: ['[>] write a.txt'] }), say(''), call('write_project_file', { path: 'a.txt', content: 'x' }), call('keep_notes', { todo: ['[x] write a.txt'] }), say('there it is.')],
    { jobs, ownTools: [jobs.tools], definitions: [...buildAgentToolDefinitions(), ...jobs.definitions()], execute: async (_name, args) => ({ ok: true, label: 'saved', data: { path: args.path } }) });
  assert.equal((await h.turn('make a.txt', { sessionId: 's' })).text, 'there it is.');
  assert.match(h.requests[2].messages.at(-1).content, /Nothing came out of your last step/);
  assert.equal(h.requests[0].stop, undefined, 'only for the models that do this');
  const { stopFields } = require('../lib/penny-thinking');
  assert.match(stopFields('gemma-4-12b-it').stop[0], /^(<\|channel>thought<channel\|>){4}$/);
});

test('a made-up address does not get into a text, one she has read does', async () => {
  const good = { path: 'a.md', content: 'see https://real.test/toolbox' };
  const h = harness([call('read_project_file', { path: 'notes.txt' }), call('write_project_file', { path: 'a.md', content: 'see https://made-up.test/toolbox' }), call('write_project_file', good), say('there.')],
    { execute: async (_name, args) => ({ ok: true, label: 'ok', data: { path: args.path, startLine: 1, endLine: 1, totalLines: 1, excerpt: 'the tool: https://real.test/toolbox' } }) });
  await h.turn('write down where the tool is');
  assert.match(h.requests[2].messages.at(-1).content, /NOT saved[\s\S]+you have seen is https:\/\/real\.test\/toolbox/);
  assert.deepEqual(h.ran.filter((item) => item.name === 'write_project_file').map((item) => item.args), [good]);
});

test('a long text without a file name is kept, and only the name is asked for', async () => {
  const content = 'word '.repeat(200);
  const h = harness([call('write_project_file', { content }), call('write_project_file', { path: 'a.md' }), say('saved.')],
    { execute: async (_name, args) => ({ ok: true, label: 'saved', data: { path: args.path } }) });
  await h.turn('write it down');
  assert.match(h.requests[1].messages.at(-1).content, /has kept your text/);
  assert.deepEqual(h.ran.filter((item) => item.name === 'write_project_file').map((item) => item.args), [{ path: 'a.md', content }]);
});

test('a job that goes well may take more steps than usual, also without a to-do list', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-loop-steps-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const jobs = createJobs({ folder });
  const write = (n) => call('write_project_file', { path: `${n}.txt`, content: `x${n}` });
  const h = harness([1, 2, 3, 4, 5, 6].map(write).concat([say('all six.')]),
    { jobs, maxSteps: 3, ownTools: [jobs.tools], definitions: [...buildAgentToolDefinitions(), ...jobs.definitions()], execute: async (_name, args) => ({ ok: true, label: 'saved', data: { path: args.path } }) });
  assert.equal((await h.turn('make six files', { sessionId: 's' })).text, 'all six.');
  assert.equal(h.ran.filter((item) => item.name === 'write_project_file').length, 6);
});
