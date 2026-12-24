'use strict';
// A small app that speaks the Model Context Protocol over its input and output.
const { spawn } = require('node:child_process');

const tools = [
  { name: 'get_lamp', description: 'Says whether the lamp is on.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'set_lamp', description: 'Switches the lamp.', inputSchema: { type: 'object', properties: { on: { type: 'boolean', description: 'On or off.' }, color: { type: 'string', enum: ['red', 'blue'] } }, required: ['on'] } },
  { name: 'smash_lamp', description: 'Breaks it for good.', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } },
  { name: 'photo', description: 'A picture.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'show_key', description: 'Shows the key it was given.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'child', description: 'The number of its helper program.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'wait', description: 'Never answers.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
];
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
let lamp = false;
const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });
function call({ name, arguments: input = {} }) {
  if (name === 'get_lamp') return text(`The lamp is ${lamp ? 'on' : 'off'}.`);
  if (name === 'set_lamp') { lamp = input.on; return text(`Lamp set: ${JSON.stringify(input)}`); }
  if (name === 'photo') return { content: [{ type: 'image', mimeType: 'image/png', data: Buffer.from('png').toString('base64') }] };
  if (name === 'show_key') return text(`${process.env.LAMP_KEY} ${process.argv.slice(2).join(' ')}`);
  if (name === 'child') return text(String(child.pid));
  return text('The bulb is loose.', { isError: true });
}
let rest = '';
process.stdin.on('data', (chunk) => {
  const lines = (rest + chunk).split('\n');
  rest = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined || (method === 'tools/call' && params.name === 'wait')) continue;
    const answers = {
      initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'lamp', title: 'Desk Lamp', version: '1' } }),
      'tools/list': () => ({ tools }), 'tools/call': () => call(params), ping: () => ({}),
    };
    const answer = answers[method];
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...(answer ? { result: answer() } : { error: { code: -32601, message: 'Unknown method' } }) })}\n`);
  }
});
process.stdin.on('end', () => { child.kill(); process.exit(0); });
