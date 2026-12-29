import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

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
    assert.equal(status.status, 'documented');
    assert.ok(!output.includes(syntheticKey));
  });
}

const catalog = JSON.parse(readFileSync(new URL('../connections/catalog.json', import.meta.url), 'utf8'));

const ALLOWED_CATEGORIES = new Set(['dev', 'cloud', 'data', 'productivity', 'payments', 'docs']);

test('trusted MCP catalog has unique ids, valid categories, concise summaries, and expected featured core entries', () => {
  const ids = catalog.connections.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of catalog.connections) {
    assert.equal(new URL(c.url).protocol, 'https:');
    assert.ok(typeof c.summary === 'string' && c.summary.trim().length > 0, `${c.id}: summary`);
    assert.ok(ALLOWED_CATEGORIES.has(c.category), `${c.id}: invalid category ${c.category}`);
    assert.equal(c.status, 'documented', `${c.id}: status`);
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

for (const connection of catalog.connections.filter(c => c.auth === 'bearer' && c.status === 'documented')) {
  test(`${connection.id} uses the native host bearer field, without a nested extension or secret`, t => {
    const output = run(t, ['show', connection.id], { [connection.env]: syntheticKey });
    const config = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1));
    assert.deepEqual(config, { servers: { [connection.id]: { url: connection.url, bearer_token_env_var: connection.env } } });
    assert.ok(!output.includes(syntheticKey));
  });
}

test('Atomic Mail uses browser login for a dedicated inbox without assuming access', t => {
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
