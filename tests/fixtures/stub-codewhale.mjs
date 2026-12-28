#!/usr/bin/env node
// Stands in for the codewhale CLI in runner tests. State lives in CODEWHALE_HOME.
import fs from 'node:fs';
import path from 'node:path';

const home = process.env.CODEWHALE_HOME;
const file = path.join(home, 'stub-state.json');
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { servers: {}, signedIn: {} };
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const behavior = JSON.parse(process.env.STUB_BEHAVIOR ?? '{}');
const args = process.argv.slice(2);
const fail = message => { console.error(message); process.exit(1); };

if (args[0] === '--version') { console.log('codewhale 9.9.9 (abcdef123456)'); process.exit(0); }
if (args[0] === 'config') process.exit(0);
if (args[0] !== 'mcp') fail(`unexpected ${args.join(' ')}`);
const [, verb, id] = args;
const server = state.servers[id];
const needsSignIn = server?.oauth && !state.signedIn[id] && !behavior.logoutKeepsAccess;
if (verb === 'add') {
  state.servers[id] = { url: args[args.indexOf('--url') + 1], oauth: Boolean(behavior.oauth), bearer: args.includes('--bearer-token-env-var') };
  save();
} else if (verb === 'remove') {
  delete state.servers[id];
  delete state.signedIn[id];
  save();
} else if (verb === 'login') {
  if (behavior.loginFails) fail('sign-in was cancelled');
  state.signedIn[id] = true;
  save();
} else if (verb === 'logout') {
  delete state.signedIn[id];
  save();
} else if (verb === 'connect') {
  if (!server || behavior.connectFails || needsSignIn) fail(`MCP server ${id} failed: ${typeof behavior.connectFails === 'string' ? behavior.connectFails : 'authorization required'}`);
  console.log(`Connected to MCP server: ${id}`);
} else if (verb === 'tools') {
  if (!server || needsSignIn) fail('authorization required');
  const tools = behavior.tools ?? ['search', 'write'];
  const shown = behavior.restartLosesTool && state.listed ? tools.slice(1) : tools;
  state.listed = true;
  save();
  console.log(JSON.stringify(shown.map(name => ({ server: id, name, input_schema: {} }))));
} else if (verb === 'call') {
  if (needsSignIn) fail('authorization required');
  if (behavior.callError) console.log(JSON.stringify({ isError: true, content: [{ type: 'text', text: typeof behavior.callError === 'string' ? behavior.callError : 'upstream refused' }] }));
  else console.log(JSON.stringify({ content: [{ type: 'text', text: behavior.callText ?? `result for ${args[3]} ${args[4]}` }] }));
} else {
  fail(`unexpected mcp ${verb}`);
}
