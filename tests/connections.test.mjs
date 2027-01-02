import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { tokenEnv, tokenProblem } from '../scripts/connection-token.mjs';
import { CATEGORIES } from '../scripts/import-connections.mjs';

const script = fileURLToPath(new URL('../scripts/connections.mjs', import.meta.url));
const syntheticKey = 'synthetic-github-token-not-a-real-credential';

function run(t, args, extraEnv = {}) {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'codewhale-connections-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  return execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    cwd: temp,
    env: { PATH: path.dirname(process.execPath), HOME: temp, ...extraEnv },
  });
}

test('GitHub setup emits the documented remote endpoint and host-owned bearer source', t => {
  const output = run(t, ['show', 'github'], { GITHUB_PERSONAL_ACCESS_TOKEN: syntheticKey });
  const json = output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1);
  const config = JSON.parse(json);
  assert.equal(config.servers.github.url, 'https://api.githubcopilot.com/mcp/readonly');
  assert.equal(config.servers.github.bearer_token_env_var, 'GITHUB_PERSONAL_ACCESS_TOKEN');
  assert.equal(config.servers.github.headers, undefined);
  assert.ok(!output.includes(syntheticKey));
  assert.ok(!output.includes('mcp login'));
  assert.ok(output.includes('codewhale doctor'));
  assert.ok(!output.includes('codewhale mcp doctor'));
});

for (const [label, extraEnv, expected] of [
  ['missing', {}, 'missing'],
  ['present', { GITHUB_PERSONAL_ACCESS_TOKEN: syntheticKey }, 'present (not validated)'],
]) {
  test(`GitHub doctor reports ${label} credentials without claiming service acceptance`, t => {
    const output = run(t, ['doctor', 'github'], extraEnv);
    const status = JSON.parse(output);
    assert.equal(status.credential, expected);
    assert.equal(status.authenticated, false);
    assert.equal(status.tools_verified, false);
    assert.equal(status.status, 'needs-sign-in');
    assert.ok(!output.includes(syntheticKey));
  });
}

const catalog = JSON.parse(readFileSync(new URL('../connections/catalog.json', import.meta.url), 'utf8'));

test('trusted MCP catalog has unique ids, valid categories, concise summaries, and expected featured core entries', () => {
  const ids = catalog.connections.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(catalog.connections.map(c => c.url)).size, ids.length, 'one entry per address');
  // The limits the Platform and the App hold every entry to.
  const line = (value, limit) => typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);
  for (const c of catalog.connections) {
    assert.match(c.id, /^[a-z][a-z0-9-]{1,63}$/, `${c.id}: id`);
    assert.ok(line(c.name, 80), `${c.id}: name`);
    assert.ok(line(c.summary, 280), `${c.id}: summary`);
    assert.ok(c.note === undefined || line(c.note, 400), `${c.id}: note`);
    for (const address of [c.url, c.docs]) {
      const url = new URL(address);
      assert.ok(url.protocol === 'https:' && !url.username && !url.password && !new URL(c.url).hash, `${c.id}: ${address}`);
    }
    assert.ok(['none', 'oauth', 'bearer'].includes(c.auth), `${c.id}: auth ${c.auth}`);
    assert.equal(c.auth === 'bearer' ? tokenProblem(c.token) : c.token, c.auth === 'bearer' ? null : undefined, `${c.id}: token`);
    assert.equal(typeof c.featured, 'boolean', `${c.id}: featured`);
    assert.ok(CATEGORIES.has(c.category), `${c.id}: invalid category ${c.category}`);
    assert.ok(['qualified', 'failed', 'needs-sign-in', 'needs-read', 'documented'].includes(c.status), `${c.id}: status ${c.status}`);
  }
  const byId = Object.fromEntries(catalog.connections.map(c => [c.id, c]));
  for (const required of ['stripe', 'linear', 'cloudflare', 'cloudflare-docs', 'railway', 'clerk', 'axiom', 'expo', 'calcom', 'huggingface', 'github']) {
    assert.ok(byId[required], `missing trusted MCP ${required}`);
  }
  for (const featured of ['stripe', 'railway', 'clerk', 'axiom', 'expo', 'calcom', 'huggingface']) {
    assert.equal(byId[featured].featured, true, `${featured} should be featured`);
  }
  assert.ok(Array.isArray(byId.stripe.enabledTools) && byId.stripe.enabledTools.includes('stripe_api_read'));
  assert.equal(byId.github.featured, false);
});

const vendors = JSON.parse(readFileSync(new URL('../connections/vendor-review.json', import.meta.url), 'utf8'));

test('the guides state the size of the catalog as it is', () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
  const say = number => number.toLocaleString('en-US');
  const imported = catalog.connections.filter(c => c.registry).length;
  const documented = Object.keys(vendors.list).length;
  const categories = new Set(catalog.connections.map(c => c.category)).size;
  for (const file of ['README.md', 'docs/CONNECTIONS.md', 'whalewiki/pages/integrations.md']) {
    assert.ok(read(file).includes(`${say(catalog.connections.length)} remote MCP servers`), `${file}: says how many servers there are`);
    assert.ok(read(file).includes(`in ${categories} categories`), `${file}: says how many categories there are`);
  }
  assert.ok(read('docs/CONNECTIONS.md').includes(`${say(catalog.connections.length - imported - documented)} entries are kept by hand. ${catalog.connections.filter(c => c.featured).length} of them are \`featured\``));
  assert.ok(read('docs/CONNECTIONS.md').includes(`${say(imported)} come from the official MCP Registry`));
  assert.ok(read('docs/CONNECTIONS.md').includes(`${say(documented)} come from the vendor's own documentation`));
  assert.ok(read('docs/CONNECTIONS.md').includes(`${say(catalog.connections.filter(c => c.auth === 'bearer').length)} entries take a key`));
});

test('the list puts tried entries first, can be narrowed, and never offers one that failed', t => {
  const all = run(t, ['list']).split('\n').filter(line => /^[a-z]/.test(line)).map(line => line.split(/\s+/));
  assert.equal(all.length, catalog.connections.filter(c => c.status !== 'failed').length);
  const firstUntried = all.findIndex(row => row[2] !== 'qualified');
  assert.ok(all.slice(firstUntried).every(row => row[2] !== 'qualified'));
  const payments = run(t, ['list', 'payments']);
  assert.match(payments, /^stripe\s/m);
  assert.doesNotMatch(payments, /^linear\s/m);
});

for (const connection of catalog.connections.filter(c => c.auth === 'bearer')) {
  test(`${connection.id} names the variable that holds its key, never the key`, t => {
    const variable = tokenEnv(connection);
    const output = run(t, ['show', connection.id], { [variable]: syntheticKey });
    const config = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1));
    const [header] = connection.token.headers ?? [];
    assert.deepEqual(config, { servers: { [connection.id]: { url: connection.url, ...(header ? { env_headers: { [header.name]: variable } } : { bearer_token_env_var: variable }) } } });
    assert.ok(output.includes(`Make a key: ${connection.token.url}`));
    if (header?.scheme) assert.ok(output.includes(`The value of ${variable} is the word ${header.scheme}, a space, and the key.`));
    assert.ok(!output.includes(syntheticKey));
    assert.equal(JSON.parse(run(t, ['doctor', connection.id], { [variable]: syntheticKey })).credential, 'present (not validated)');
  });
}

test('Atomic Mail uses browser login for a dedicated inbox without assuming access', t => {
  assert.match(run(t, ['list', 'email']), /^atomicmail\s/m);
  assert.match(run(t, ['list', 'inbox']), /^atomicmail\s/m);
  const output = run(t, ['show', 'atomicmail']);
  assert.ok(output.includes('codewhale mcp add atomicmail --url https://mcp.atomicmail.ai/mcp'));
  assert.ok(output.includes('codewhale mcp login atomicmail'));
  assert.ok(output.includes('https://docs.atomicmail.ai/mcp-remote'));
  const status = JSON.parse(run(t, ['doctor', 'atomicmail']));
  assert.equal(status.credential, 'interactive OAuth required');
  assert.equal(status.authenticated, false);
  assert.equal(status.tools_verified, false);
});

test('OAuth setup uses the released CLI command shape and the existing doctor command', t => {
  const output = run(t, ['show', 'linear']);
  assert.ok(output.includes('codewhale mcp add linear --url https://mcp.linear.app/mcp'));
  assert.ok(output.includes('codewhale doctor'));
  assert.ok(!output.includes('codewhale mcp doctor'));
  assert.ok(output.includes('codewhale mcp login linear\n'));
  const status = JSON.parse(run(t, ['doctor', 'linear']));
  assert.equal(status.credential, 'interactive OAuth required');
  assert.equal(status.authenticated, false);
  assert.equal(status.tools_verified, false);
});
