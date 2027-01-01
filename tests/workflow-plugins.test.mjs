import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkPackages, checkWorkflow} from '../scripts/check-workflow-plugins.mjs';
import {packagePlugin, ROOT} from '../scripts/package-plugin.mjs';

test('packaged plugins have distinct setup paths and expose only reviewed tools', () => {
  const rows = checkPackages();
  assert.deepEqual(rows.map(row => [row.serverId, row.auth, row.readTools, row.writeTools]), [
    ['plugin-15-github-workflow-github', 'bearer', 9, 4],
    ['plugin-15-linear-workflow-linear', 'oauth', 11, 3],
    ['plugin-15-notion-workflow-notion', 'oauth', 2, 0],
  ]);
});

function fixture(t, id) {
  const work = mkdtempSync(join(tmpdir(), 'cw-plugin-review-'));
  t.after(() => rmSync(work, {recursive: true, force: true}));
  const {path} = packagePlugin(id + '-workflow', work);
  const {connections} = JSON.parse(readFileSync(join(ROOT, 'connections/catalog.json')));
  const recipe = connections.find(item => item.id === id);
  const file = join(path, 'mcp.json');
  const doc = JSON.parse(readFileSync(file));
  return {path, recipe, file, doc};
}

test('a host sign-in bundle cannot pick a client, supply headers, change address or add a server', t => {
  const {path, recipe, file, doc} = fixture(t, 'linear');
  for (const mutate of [
    servers => { servers.linear.extensions['net.codewhale'].oauth = {client_id: 'example'}; },
    servers => { servers.linear.extensions['net.codewhale'].bearer_token_env_var = 'OTHER_VARIABLE'; },
    servers => { servers.linear.headers = {Authorization: 'do-not-display'}; },
    servers => { servers.linear.url += '/new'; },
    servers => { servers.extra = servers.linear; },
  ]) {
    const changed = structuredClone(doc);
    mutate(changed.mcpServers);
    writeFileSync(file, JSON.stringify(changed));
    assert.throws(() => checkWorkflow('linear', path, recipe), {message: 'linear-workflow needs review for server declaration'});
  }
});

test('the Notion tool filter rejects writes, duplicates and missing filters', t => {
  const {path, recipe, file, doc} = fixture(t, 'notion');
  const ext = doc.mcpServers.notion.extensions['net.codewhale'];
  for (const tools of [undefined, [], [...ext.enabled_tools, 'notion-update-page'], ['notion-fetch', 'notion-fetch']]) {
    ext.enabled_tools = tools;
    writeFileSync(file, JSON.stringify(doc));
    assert.throws(() => checkWorkflow('notion', path, recipe), /tool filter/);
  }
});

test('the GitHub workflow keeps its own token setup and the catalog keeps its read-only URL', t => {
  const {path, recipe, file, doc} = fixture(t, 'github');
  assert.throws(() => checkWorkflow('github', path, {...recipe, url: doc.mcpServers.github.url}), /catalog endpoint/);
  delete doc.mcpServers.github.extensions['net.codewhale'].bearer_token_env_var;
  writeFileSync(file, JSON.stringify(doc));
  assert.throws(() => checkWorkflow('github', path, recipe), /server declaration/);
});
