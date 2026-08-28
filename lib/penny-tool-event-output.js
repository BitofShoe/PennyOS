'use strict';

/**
 * Tool-card output bridge (2026-08-27 tool-cards slice).
 *
 * Shapes a tool result into a bounded, presentation-safe `output` field on
 * the `tool` done event so ACP clients can render real command output on
 * tool cards. This is an EXPLICIT per-tool whitelist: tools outside it
 * produce no `output` field at all, keeping their event bytes identical to
 * before this slice. run_shell's executor already tail-bounds stdout/stderr
 * (8 KiB / 4 KiB); the caps here are a second, consumer-facing bound for
 * every relay of the event stream (SSE → CLI NDJSON → ACP rawOutput).
 *
 * Model-agnostic by construction: it reads result data shapes, never models.
 */

const STDOUT_CAP = 4096;
const STDERR_CAP = 2048;

/**
 * @param {string} name tool name
 * @param {{ ok?: boolean, data?: unknown } | null} result executePennyTool result
 * @returns {object | undefined} bounded output payload, or undefined to omit
 */
function buildToolEventOutput(name, result) {
  if (name !== 'run_shell') return undefined;
  const data = result?.data;
  if (!data || typeof data !== 'object') return undefined;
  const output = {
    kind: 'shell',
    ok: data.ok === true,
    exitCode: typeof data.exitCode === 'number' ? data.exitCode : null,
    // Keep the TAIL: the end of command output carries the result of the
    // command; the head is usually noise the model already saw in context.
    stdout: typeof data.stdout === 'string' ? data.stdout.slice(-STDOUT_CAP) : '',
    stderr: typeof data.stderr === 'string' ? data.stderr.slice(-STDERR_CAP) : '',
    truncated: data.truncated === true,
  };
  if (data.timedOut === true) output.timedOut = true;
  if (data.denied === true) output.denied = true;
  if (data.blocked === true) output.blocked = true;
  if (typeof data.durationMs === 'number') output.durationMs = data.durationMs;
  return output;
}

module.exports = { buildToolEventOutput, STDOUT_CAP, STDERR_CAP };
