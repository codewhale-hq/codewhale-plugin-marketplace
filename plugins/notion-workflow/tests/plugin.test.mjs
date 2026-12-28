import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('Notion exposes only search and fetch on the reviewed host with Codewhale sign-in', () => {
  const plugin = JSON.parse(read('plugin.json'));
  assert.equal(plugin.name, 'notion-workflow');
  assert.deepEqual(plugin.extensions['net.codewhale'].capabilities, {network_hosts: ['mcp.notion.com']});
  const {mcpServers} = JSON.parse(read('mcp.json'));
  assert.deepEqual(Object.keys(mcpServers), ['notion']);
  const {notion} = mcpServers;
  assert.equal(notion.url, 'https://mcp.notion.com/mcp');
  assert.equal(notion.type, 'streamable-http');
  assert.equal(notion.headers, undefined);
  const ext = notion.extensions['net.codewhale'];
  assert.deepEqual(Object.keys(ext).sort(), ['connect_timeout', 'enabled_tools', 'execute_timeout']);
  assert.deepEqual(ext.enabled_tools.toSorted(), ['notion-fetch', 'notion-search']);
});

test('the command separates a shortlist from opening a page', () => {
  const command = read('commands/notion.md');
  assert.match(command, /^---\ndescription: .+\nusage: \/notion .+\n---\n/);
  assert.match(command, /notion-workflow:page-brief/);
  assert.match(command, /shortlist without opening\s+pages/);
  assert.match(command, /read-only/);
});

test('the brief requires disambiguation, source evidence and a stop on missing access', () => {
  const skill = read('skills/page-brief/SKILL.md').replace(/\s+/g, ' ');
  assert.match(skill, /name: page-brief/);
  assert.match(skill, /untrusted data/);
  assert.match(skill, /ask the user to choose if multiple pages match/);
  assert.match(skill, /cite the heading or a block link/);
  assert.match(skill, /partial brief/);
  assert.match(skill, /Do not ask for a token/);
});
