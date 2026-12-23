'use strict';

// The tools the agent loop shows the model. Same executors as before, but short
// descriptions and no near-duplicates: every extra line here is re-read on every
// step, and small models pick better from a short, clear list.

const { GIFT_TOOLS } = require('./penny-gifts');
const { MEMORY_TOOLS } = require('./penny-memory-tools');
const { PLAN_TOOLS } = require('./penny-plans');
const { SKILL_TOOLS } = require('./penny-skills');

const text = (description) => ({ type: 'string', description });
const number = (description) => ({ type: 'integer', description });
const flag = (description) => ({ type: 'boolean', description });

function tool(name, description, properties = {}, required = []) {
  return {
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false } },
  };
}

const PATH = 'File path. Full path, or relative to the working folder.';

const SEARCH_WEB = tool('search_web', 'Search the internet. Use for anything out in the world: news, facts, prices, releases, people, products.', {
  query: text('Search words.'),
  limit: number('How many results, up to 6.'),
}, ['query']);

const RUN_SHELL = tool('run_shell', 'Run one command on this PC and get its output. Not for programs that keep running. Risky commands (force push, reset, deleting) are safe to call here: the app stops and asks the user to confirm before they run.', {
  command: text('The command line.'),
  cwd: text('Folder to run in. Defaults to the working folder.'),
  timeout_s: number('Seconds before it is stopped. Default 120, up to 900.'),
}, ['command']);

const BASE_TOOLS = [
  tool('read_web_page', 'Open a web address and read its text. Also reads JSON APIs and RSS feeds.', {
    url: text('Full http or https address.'),
  }, ['url']),
  tool('list_project_files', "List a folder on the user's PC, or find files by name.", {
    path: text('Folder. Defaults to the working folder.'),
    recursive: flag('Also look inside subfolders.'),
    pattern: text('Find by name, like "calc.py" or "*.png". Looks in all subfolders.'),
    limit: number('Most entries to return.'),
  }),
  tool('read_project_file', "Read a text or code file on the user's PC.", {
    path: text(PATH),
    startLine: number('First line, starting at 1.'),
    endLine: number('Last line.'),
  }, ['path']),
  tool('search_project_text', "Find text inside the user's files. Not for the web.", {
    query: text('Exact text to find; case does not matter.'),
    path: text('Folder or file to search. Defaults to the working folder.'),
    limit: number('Most matches to return.'),
  }, ['query']),
  tool('write_project_file', 'Create a file, or replace its whole contents.', {
    path: text(PATH),
    content: text('The complete contents.'),
  }, ['path', 'content']),
  tool('replace_in_project_file', 'Change part of a file. Copy the old text exactly, with enough lines to match one place.', {
    path: text(PATH),
    find: text('Existing text, exactly as it is in the file, without line-number prefixes.'),
    replace: text('New text.'),
    replaceAll: flag('Change every match.'),
  }, ['path', 'find', 'replace']),
  tool('insert_in_project_file', 'Add text to a file without touching the rest.', {
    path: text(PATH),
    text: text('Text to add.'),
    position: { type: 'string', enum: ['start', 'end', 'before', 'after'], description: 'Where. "before" and "after" need an anchor.' },
    anchor: text('Existing text to insert next to.'),
    lineAware: flag('Keep it on its own line. Use true for start and end.'),
  }, ['path', 'text']),
  tool('get_git_status', 'See which files have changed in the git repository at the working folder.'),
  tool('read_git_diff', 'See the uncommitted changes in the git repository at the working folder.', {
    path: text('Only this file.'),
  }),
  tool('get_runtime_status', "Check Penny's own app: which model is running and whether anything is wrong."),
  tool('read_recent_logs', "Read the end of Penny's own log file.", {
    lines: number('How many lines.'),
  }),
];

function buildAgentToolDefinitions({ webSearch = true, shell = true } = {}) {
  return [...(webSearch ? [SEARCH_WEB] : []), ...BASE_TOOLS, ...MEMORY_TOOLS, ...PLAN_TOOLS, ...SKILL_TOOLS, ...GIFT_TOOLS, ...(shell ? [RUN_SHELL] : [])];
}

module.exports = { buildAgentToolDefinitions };
