import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { qualifyEntry, statusFor, summarize, readReceipts, RECEIPT_SCHEMA, STEPS } from '../scripts/qualify-connections.mjs';

const stub = fileURLToPath(new URL('./fixtures/stub-codewhale.mjs', import.meta.url));
const client = { name: 'codewhale', version: '9.9.9', commit: 'abcdef123456', os: 'test' };

function qualify(t, entry, behavior = {}, options = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'qualify-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const before = process.env.STUB_BEHAVIOR;
  process.env.STUB_BEHAVIOR = JSON.stringify(behavior);
  try {
    return qualifyEntry(entry, { codewhale: process.execPath, codewhalePrefix: [stub], kind: 'fixture', timeout: 30, signIn: false, ...options }, home, client);
  } finally {
    if (before === undefined) delete process.env.STUB_BEHAVIOR; else process.env.STUB_BEHAVIOR = before;
  }
}
const results = receipt => STEPS.map(step => receipt.steps[step].result);
const open = { id: 'docs', name: 'Docs', url: 'https://docs.example/mcp', auth: 'none', qualify: { read: { tool: 'search', arguments: { q: 'x' }, expect: 'result for search' } } };
const signedIn = { ...open, id: 'tracker', name: 'Tracker', auth: 'oauth' };

test('a sign-in-free entry qualifies when connect, list, read and restart pass', t => {
  const receipt = qualify(t, open);
  assert.equal(receipt.schema, RECEIPT_SCHEMA);
  assert.equal(receipt.verdict, 'qualified');
  assert.deepEqual(results(receipt), ['pass', 'pass', 'pass', 'pass', 'not-applicable']);
  assert.equal(receipt.steps.list_tools.tools, 2);
  assert.deepEqual(receipt.client, client);
});

test('an entry that needs sign-in is left alone until the operator asks for it', t => {
  const receipt = qualify(t, signedIn, { oauth: true });
  assert.equal(receipt.verdict, 'needs-sign-in');
  assert.deepEqual(results(receipt), ['not-run', 'not-run', 'not-run', 'not-run', 'not-run']);
});

test('a signed-in entry must lose access after sign-out to qualify', t => {
  const good = qualify(t, signedIn, { oauth: true }, { signIn: true });
  assert.equal(good.verdict, 'qualified');
  assert.deepEqual(results(good), ['pass', 'pass', 'pass', 'pass', 'pass']);
  const leaky = qualify(t, signedIn, { oauth: true, logoutKeepsAccess: true }, { signIn: true });
  assert.equal(leaky.verdict, 'failed');
  assert.equal(leaky.steps.revoke.result, 'fail');
  assert.match(leaky.steps.revoke.detail, /2 tools still listed after sign-out/);
});

test('each failing step is named and later steps are not claimed', t => {
  const noConnect = qualify(t, open, { connectFails: true });
  assert.deepEqual(results(noConnect), ['fail', 'not-run', 'not-run', 'not-run', 'not-run']);
  const cancelled = qualify(t, signedIn, { oauth: true, loginFails: true }, { signIn: true });
  assert.equal(cancelled.steps.connect.result, 'fail');
  assert.equal(cancelled.verdict, 'failed');
  const toolError = qualify(t, open, { callError: true });
  assert.equal(toolError.steps.read.result, 'fail');
  assert.match(toolError.steps.read.detail, /tool error: upstream refused/);
  const wrongText = qualify(t, open, { callText: 'something else entirely' });
  assert.match(wrongText.steps.read.detail, /result lacks/);
  const missingTool = qualify(t, { ...open, qualify: { read: { tool: 'absent' } } });
  assert.match(missingTool.steps.read.detail, /does not list this tool/);
  const drift = qualify(t, open, { restartLosesTool: true });
  assert.equal(drift.steps.restart.result, 'fail');
  assert.equal(drift.verdict, 'failed');
});

test('an entry with no read defined is reported as needing one, not as qualified', t => {
  const receipt = qualify(t, { ...open, qualify: undefined });
  assert.equal(receipt.steps.read.result, 'not-run');
  assert.equal(receipt.verdict, 'needs-read');
});

test('only a live receipt for the same URL sets a status', () => {
  const live = { kind: 'live', url: open.url, verdict: 'qualified' };
  assert.equal(statusFor(open, live), 'qualified');
  assert.equal(statusFor(open, { ...live, kind: 'fixture' }), 'documented');
  assert.equal(statusFor(open, { ...live, url: 'https://moved.example/mcp' }), 'documented');
  assert.equal(statusFor(signedIn, undefined), 'needs-sign-in');
  assert.equal(statusFor(open, { ...live, verdict: 'failed' }), 'failed');
  const catalog = { connections: [open, signedIn] };
  assert.deepEqual(summarize(catalog, [{ id: 'docs', ...live }]),
    { entries: 2, qualified: 1, failed: 0, 'needs-sign-in': 1, 'needs-read': 0, documented: 0, needs_sign_in: 1, needs_read: 0 });
});

const catalog = JSON.parse(readFileSync(new URL('../connections/catalog.json', import.meta.url), 'utf8'));
const receiptDir = fileURLToPath(new URL('../connections/qualification/', import.meta.url));

test('every status in the catalog is the one its receipt gives', () => {
  const receipts = new Map(readReceipts(receiptDir).map(receipt => [receipt.id, receipt]));
  for (const entry of catalog.connections) {
    assert.equal(entry.status, statusFor(entry, receipts.get(entry.id)), `${entry.id}: status`);
    if (entry.status !== 'qualified') continue;
    const receipt = receipts.get(entry.id);
    assert.equal(receipt.kind, 'live', `${entry.id}: a qualified entry needs a live receipt`);
    for (const step of STEPS) {
      assert.ok(['pass', 'not-applicable'].includes(receipt.steps[step].result), `${entry.id}: ${step}`);
    }
    assert.equal(receipt.steps.read.tool, entry.qualify.read.tool, `${entry.id}: the receipt read the tool the catalog names`);
    assert.match(receipt.client.commit, /^[0-9a-f]{7,40}$/, `${entry.id}: client commit`);
  }
  if (existsSync(receiptDir)) {
    const ids = new Set(catalog.connections.map(entry => entry.id));
    for (const name of readdirSync(receiptDir)) {
      if (name !== 'preflight.json') assert.ok(ids.has(name.replace(/\.json$/, '')), `${name}: receipt without a catalog entry`);
    }
  }
});
