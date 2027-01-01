import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { check, finding, problem, qualifyEntry, readChecks, record, statusFor, summarize, readReceipts, writeChecks, CHECKS_SCHEMA, RECEIPT_SCHEMA, STEPS } from '../scripts/qualify-connections.mjs';

const stub = fileURLToPath(new URL('./fixtures/stub-codewhale.mjs', import.meta.url));
const client = { name: 'codewhale', version: '9.9.9', commit: 'abcdef123456', os: 'test' };

const stubClient = { codewhale: process.execPath, codewhalePrefix: [stub], timeout: 30, signIn: false };
function temporary(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'qualify-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
function behave(t, behavior) {
  const before = process.env.STUB_BEHAVIOR;
  process.env.STUB_BEHAVIOR = JSON.stringify(behavior);
  t.after(() => { if (before === undefined) delete process.env.STUB_BEHAVIOR; else process.env.STUB_BEHAVIOR = before; });
}
async function qualify(t, entry, behavior = {}, options = {}, guesses = []) {
  behave(t, behavior);
  return qualifyEntry(entry, { ...stubClient, kind: 'fixture', ...options }, temporary(t), client, guesses);
}
const results = receipt => STEPS.map(step => receipt.steps[step].result);
const open = { id: 'docs', name: 'Docs', url: 'https://docs.example/mcp', auth: 'none', qualify: { read: { tool: 'search', arguments: { q: 'x' }, expect: 'result for search' } } };
const signedIn = { ...open, id: 'tracker', name: 'Tracker', auth: 'oauth' };

test('a sign-in-free entry qualifies when connect, list, read and restart pass', async t => {
  const receipt = await qualify(t, open);
  assert.equal(receipt.schema, RECEIPT_SCHEMA);
  assert.equal(receipt.verdict, 'qualified');
  assert.deepEqual(results(receipt), ['pass', 'pass', 'pass', 'pass', 'not-applicable']);
  assert.equal(receipt.steps.list_tools.tools, 2);
  assert.deepEqual(receipt.client, client);
});

test('an entry that needs sign-in is left alone until the operator asks for it', async t => {
  const receipt = await qualify(t, signedIn, { oauth: true });
  assert.equal(receipt.verdict, 'needs-sign-in');
  assert.deepEqual(results(receipt), ['not-run', 'not-run', 'not-run', 'not-run', 'not-run']);
});

test('a signed-in entry must lose access after sign-out to qualify', async t => {
  const good = await qualify(t, signedIn, { oauth: true }, { signIn: true });
  assert.equal(good.verdict, 'qualified');
  assert.deepEqual(results(good), ['pass', 'pass', 'pass', 'pass', 'pass']);
  const leaky = await qualify(t, signedIn, { oauth: true, logoutKeepsAccess: true }, { signIn: true });
  assert.equal(leaky.verdict, 'failed');
  assert.equal(leaky.steps.revoke.result, 'fail');
  assert.match(leaky.steps.revoke.detail, /2 tools still listed after sign-out/);
});

test('each failing step is named and later steps are not claimed', async t => {
  const noConnect = await qualify(t, open, { connectFails: true });
  assert.deepEqual(results(noConnect), ['fail', 'not-run', 'not-run', 'not-run', 'not-run']);
  const cancelled = await qualify(t, signedIn, { oauth: true, loginFails: true }, { signIn: true });
  assert.equal(cancelled.steps.connect.result, 'fail');
  assert.equal(cancelled.verdict, 'failed');
  const toolError = await qualify(t, open, { callError: true });
  assert.equal(toolError.steps.read.result, 'fail');
  assert.match(toolError.steps.read.detail, /tool error: upstream refused/);
  const wrongText = await qualify(t, open, { callText: 'something else entirely' });
  assert.match(wrongText.steps.read.detail, /result lacks/);
  const missingTool = await qualify(t, { ...open, qualify: { read: { tool: 'absent' } } });
  assert.match(missingTool.steps.read.detail, /does not list this tool/);
  const drift = await qualify(t, open, { restartLosesTool: true });
  assert.equal(drift.steps.restart.result, 'fail');
  assert.equal(drift.verdict, 'failed');
});

test('an entry with no read defined is reported as needing one, not as qualified', async t => {
  const receipt = await qualify(t, { ...open, qualify: undefined });
  assert.equal(receipt.steps.read.result, 'not-run');
  assert.equal(receipt.verdict, 'needs-read');
});

test('the runner tries only the reads it was given, and a guess that fails is not held against the server', async t => {
  const unnamed = { ...open, qualify: undefined };
  const guessed = await qualify(t, unnamed, {}, {}, ['absent', 'search', 'write']);
  assert.equal(guessed.verdict, 'qualified');
  assert.equal(guessed.steps.read.tool, 'search', 'the first guess the server lists');
  const refused = await qualify(t, unnamed, { callError: true }, {}, ['search']);
  assert.equal(refused.verdict, 'needs-read');
  assert.match(refused.steps.read.detail, /no read worked; search: tool error: upstream refused/);
});

const key = 'synthetic-key-not-a-real-credential';
const keyed = { ...open, id: 'keyed', url: 'https://keyed.example/mcp', auth: 'bearer', token: { url: 'https://keyed.example/keys' } };
function withKey(t, value = key) {
  if (value) process.env.KEYED_API_KEY = value;
  t.after(() => { delete process.env.KEYED_API_KEY; });
}

test('an entry that takes a key waits for one, and says which variable to set', async t => {
  const without = await qualify(t, keyed);
  assert.equal(without.verdict, 'needs-sign-in');
  assert.match(without.steps.connect.detail, /^set KEYED_API_KEY/);
  withKey(t);
  const own = await qualify(t, { ...keyed, token: { ...keyed.token, headers: [{ name: 'X-Api-Key' }] } });
  assert.equal(own.verdict, 'needs-sign-in', 'the runner cannot set up a header of its own');
  assert.equal((await qualify(t, keyed)).verdict, 'qualified');
});

test('a key a server repeats back is not kept', async t => {
  withKey(t);
  const echoed = await qualify(t, { ...keyed, qualify: { read: { tool: 'search', expect: 'parts' } } }, { callText: `you sent ${key}` });
  assert.match(echoed.steps.read.detail, /result lacks/);
  const refused = await qualify(t, keyed, { callError: `no access for ${key}` });
  assert.match(refused.steps.read.detail, /no access for \[key\]/);
  const unreachable = await qualify(t, keyed, { connectFails: `401 for ${key}` });
  assert.match(unreachable.steps.connect.detail, /401 for \[key\]/);
  for (const receipt of [echoed, refused, unreachable]) assert.ok(!JSON.stringify(receipt).includes(key));
});

test('a key is not sent to an address that sends callers on, or that is not https', async t => {
  withKey(t);
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const asked = [];
  globalThis.fetch = async (url, options) => { asked.push(options); return new Response(null, { status: 308, headers: { location: 'https://elsewhere.example/mcp' } }); };
  const moved = await qualify(t, keyed, {}, { kind: 'live' });
  assert.equal(moved.verdict, 'failed');
  assert.equal(moved.steps.connect.detail, 'redirects to https://elsewhere.example; the key was not sent');
  assert.equal(moved.steps.list_tools.result, 'not-run');
  assert.ok(!JSON.stringify(asked).includes(key));
  const plain = await qualify(t, { ...keyed, url: 'http://keyed.example/mcp' }, {}, { kind: 'live' });
  assert.equal(plain.steps.connect.detail, 'not a public https address; the key was not sent');
});

test('only a live receipt for the same URL sets a status', () => {
  const live = { kind: 'live', url: open.url, verdict: 'qualified' };
  assert.equal(statusFor(open, live), 'qualified');
  assert.equal(statusFor(open, { ...live, kind: 'fixture' }), 'documented');
  assert.equal(statusFor(open, { ...live, url: 'https://moved.example/mcp' }), 'documented');
  assert.equal(statusFor(signedIn, undefined), 'needs-sign-in');
  assert.equal(statusFor(open, undefined, { url: open.url, answer: 'open', run: 'needs-read' }), 'needs-read');
  assert.equal(statusFor(open, undefined, { url: 'https://moved.example/mcp', answer: 'open', run: 'needs-read' }), 'documented');
  const catalog = { connections: [open, signedIn] };
  assert.deepEqual(summarize(catalog, [{ id: 'docs', ...live }]),
    { entries: 2, qualified: 1, failed: 0, 'needs-sign-in': 1, 'needs-read': 0, documented: 0, needs_sign_in: 1, needs_read: 0 });
});

test('a listed server fails after two bad days in a row, not one, and one good day clears it', () => {
  const live = { kind: 'live', url: open.url, verdict: 'qualified' };
  const down = { id: 'docs', url: open.url, answer: 'none', detail: 'ENOTFOUND' };
  const up = { id: 'docs', url: open.url, answer: 'open' };
  const day = (previous, row, today, more) => record(previous, row, { trouble: problem(open, row), today, ...more });
  const good = day(undefined, up, '2027-01-03');
  assert.deepEqual(good, { ...up, since: '2027-01-03' });
  const first = day(good, down, '2027-01-10');
  assert.deepEqual(first.failing, ['2027-01-10']);
  assert.equal(statusFor(open, live, first), 'qualified', 'one bad day changes nothing');
  assert.deepEqual(day(first, down, '2027-01-10').failing, ['2027-01-10'], 'a second try on the same day is the same day');
  const second = day(first, down, '2027-01-17');
  assert.equal(statusFor(open, live, second), 'failed');
  assert.deepEqual(day(second, down, '2027-01-24').failing, ['2027-01-10', '2027-01-17'], 'the row stops changing once it is settled');
  const back = day(second, up, '2027-01-31');
  assert.equal(back.failing, undefined);
  assert.equal(statusFor(open, live, back), 'qualified', 'the receipt it earned still stands');
  assert.equal(day(back, up, '2027-02-07').since, '2027-01-31', 'an unchanged finding keeps its date');
  assert.equal(day({ ...second, url: 'https://old.example/mcp' }, down, '2027-01-24').failing.length, 1, 'a new address starts afresh');
});

test('what counts as trouble depends on how the entry is listed', () => {
  const row = (extra) => ({ url: open.url, answer: 'open', ...extra });
  assert.equal(problem(open, row()), null);
  assert.equal(problem(open, row({ answer: 'sign-in', route: 'both' })), 'now asks for a sign-in');
  assert.equal(problem(open, row({ run: 'failed', detail: 'read: empty result' })), 'read: empty result');
  assert.equal(problem(open, row({ takes_secret: 'login' })), 'its login tool takes a password or key');
  assert.equal(problem(signedIn, row({ answer: 'sign-in', route: 'document' })), null);
  assert.equal(problem(signedIn, row({ route: 'both' })), null, 'a server that also answers without an account is fine');
  assert.equal(problem(signedIn, row({ answer: 'sign-in', route: 'registered-apps' })), 'no longer offers a sign-in a new client can use');
  assert.equal(problem({ ...open, auth: 'bearer' }, row({ answer: 'sign-in', route: 'undeclared', refuses: 401 })), null);
  assert.equal(problem({ ...open, auth: 'bearer' }, row()), 'no longer turns away a caller without a key');
});

test('a server that turns the check away keeps its last real finding', () => {
  const known = { id: 'docs', url: open.url, answer: 'open', since: '2026-12-27' };
  const refused = { id: 'docs', url: open.url, answer: 'refused', detail: 'HTTP 403 to an automated read' };
  const kept = record(known, refused, { today: '2027-01-03' });
  assert.deepEqual(kept, { ...known, unread_since: '2027-01-03' });
  assert.equal(record(kept, refused, { today: '2027-01-10' }).unread_since, '2027-01-03');
  assert.equal(record(kept, { id: 'docs', url: open.url, answer: 'open' }, { today: '2027-01-17' }).unread_since, undefined);
});

test("a person's failed sign-in run fails the entry at once and stands until the client gets through", () => {
  const known = { id: 'tracker', url: signedIn.url, answer: 'sign-in', route: 'both', since: '2026-12-27', run_failed: '2026-12-28 connect: login exited 1' };
  assert.equal(statusFor(signedIn, undefined, known), 'failed');
  const row = { id: 'tracker', url: signedIn.url, answer: 'sign-in', route: 'both' };
  assert.equal(record(known, row, { today: '2027-01-03' }).run_failed, known.run_failed, 'a metadata check cannot clear it');
  assert.equal(record(known, row, { client: 'qualified', today: '2027-01-03' }).run_failed, undefined);
});

test('a metadata-only check keeps what the client found', () => {
  const known = { id: 'docs', url: open.url, answer: 'open', run: 'needs-read', since: '2026-12-27' };
  const row = { id: 'docs', url: open.url, answer: 'open' };
  assert.equal(record(known, row, { today: '2027-01-03' }).run, 'needs-read');
  assert.equal(record(known, row, { client: 'qualified', today: '2027-01-03' }).run, undefined);
});

test('the table keeps one short row per server', t => {
  const folder = temporary(t);
  const receipt = { verdict: 'failed', steps: { connect: { result: 'pass' }, read: { result: 'fail', detail: `tool error:\n${'x'.repeat(400)}` } } };
  const row = finding(open, { answer: 'open', route: 'both', issuer: 'https://auth.example', tools: [{ name: 'search' }] }, receipt);
  assert.deepEqual(Object.keys(row), ['id', 'url', 'answer', 'route', 'issuer', 'run', 'detail']);
  assert.ok(row.detail.length <= 200 && !row.detail.includes('\n'));
  writeChecks(folder, { checked_at: '2026-12-27T00:00:00.000Z', listed: [{ id: 'b' }, { id: 'a' }], left_out: [] });
  const text = readFileSync(path.join(folder, 'checks.json'), 'utf8');
  assert.deepEqual(text.split('\n').slice(3, 7), ['  "listed": [', '    {"id":"a"},', '    {"id":"b"}', '  ],'], 'one line per row, in order');
  assert.equal(readChecks(folder).schema, CHECKS_SCHEMA);
  assert.deepEqual(readReceipts(folder), [], 'the table is not a receipt');
});

// The unattended check, end to end: a made-up network and the stub client.
const readable = [{ name: 'search', annotations: { readOnlyHint: true }, inputSchema: {} }, { name: 'write', inputSchema: {} }];
function serve(t, servers) {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const asked = [];
  globalThis.fetch = async (url, { method, body }) => {
    const message = body && JSON.parse(body);
    asked.push(message?.method ?? method);
    const tools = servers[url];
    const answer = result => new Response(result && JSON.stringify({ jsonrpc: '2.0', id: message.id, result }), { status: result ? 200 : 202, headers: { 'content-type': 'application/json' } });
    const response = !tools ? new Response('', { status: 404 }) : message.method === 'initialize' ? answer({ protocolVersion: '2025-11-25', serverInfo: { name: 'x' } })
      : message.method === 'tools/list' ? answer({ tools }) : answer(null);
    return Object.defineProperty(response, 'url', { value: url });
  };
  return asked;
}

test('the unattended check reads metadata, runs open servers and keeps the evidence small', async t => {
  behave(t, {});
  const out = temporary(t);
  const guess = { ...open, id: 'guess', url: 'https://guess.example/mcp', qualify: undefined };
  const byHand = { ...open, id: 'by-hand', url: 'https://byhand.example/mcp' };
  const gone = { ...open, id: 'gone', url: 'https://gone.example/mcp' };
  const options = { ...stubClient, only: null, kind: 'live', out, home: null, jobs: 2, clients: 2, metadataOnly: false, resume: false, carry: null };
  serve(t, { [open.url]: readable, [guess.url]: readable, [byHand.url]: readable.map(({ annotations, ...tool }) => tool) });
  const listed = { connections: [open, guess, byHand, gone] };
  await check(listed, options, new Date('2027-01-03T06:00:00Z'));
  const first = readChecks(out);
  const rows = Object.fromEntries(first.listed.map(row => [row.id, row]));
  assert.equal(first.checked_at, '2027-01-03T06:00:00.000Z');
  assert.deepEqual(rows.docs, { id: 'docs', url: open.url, answer: 'open', since: '2027-01-03' });
  assert.deepEqual(rows.gone, { id: 'gone', url: gone.url, answer: 'none', detail: 'HTTP 404, not an MCP answer', since: '2027-01-03', failing: ['2027-01-03'] });
  assert.deepEqual(readReceipts(out).map(receipt => [receipt.id, receipt.steps.read.tool]), [['docs', 'search'], ['guess', 'search']]);
  assert.equal(rows['by-hand'].run, undefined, 'a read the server does not mark read-only is never made without a person');

  await check(listed, { ...options, metadataOnly: true }, new Date('2027-01-10T06:00:00Z'));
  assert.deepEqual(readChecks(out).listed.find(row => row.id === 'gone').failing, ['2027-01-03', '2027-01-10']);

  // The bad day an open pull request remembers counts too.
  const carry = path.join(temporary(t), 'carry.json');
  writeFileSync(carry, JSON.stringify({ checked_at: '2027-01-17T06:00:00.000Z', listed: [{ id: 'docs', url: open.url, failing: ['2027-01-17'] }] }));
  serve(t, { [guess.url]: readable, [byHand.url]: readable, [gone.url]: readable });
  await check(listed, { ...options, metadataOnly: true, carry }, new Date('2027-01-24T06:00:00Z'));
  assert.deepEqual(readChecks(out).listed.find(row => row.id === 'docs').failing, ['2027-01-17', '2027-01-24']);
});

test('when a quarter of the list fails at once nothing is recorded', async t => {
  const out = temporary(t);
  serve(t, {});
  const connections = Array.from({ length: 20 }, (_, index) => ({ ...open, id: `s${index}`, url: `https://s${index}.example/mcp` }));
  await assert.rejects(check({ connections }, { ...stubClient, only: null, out, jobs: 8, metadataOnly: true, resume: false, carry: null }), /20 of 20 entries failed at once; nothing was recorded/);
  assert.deepEqual(readdirSync(out), []);
});

const catalog = JSON.parse(readFileSync(new URL('../connections/catalog.json', import.meta.url), 'utf8'));
const receiptDir = fileURLToPath(new URL('../connections/qualification/', import.meta.url));

test('every status in the catalog is the one its evidence gives', () => {
  const receipts = new Map(readReceipts(receiptDir).map(receipt => [receipt.id, receipt]));
  const checks = readChecks(receiptDir);
  const rows = new Map(checks.listed.map(row => [row.id, row]));
  for (const entry of catalog.connections) {
    assert.equal(rows.get(entry.id)?.url, entry.url, `${entry.id}: the table has no row for this address`);
    assert.equal(entry.status, statusFor(entry, receipts.get(entry.id), rows.get(entry.id)), `${entry.id}: status`);
    if (entry.status !== 'qualified') continue;
    const receipt = receipts.get(entry.id);
    assert.equal(receipt.kind, 'live', `${entry.id}: a qualified entry needs a live receipt`);
    for (const step of STEPS) {
      assert.ok(['pass', 'not-applicable'].includes(receipt.steps[step].result), `${entry.id}: ${step}`);
    }
    assert.equal(receipt.steps.read.tool, entry.qualify.read.tool, `${entry.id}: the receipt read the tool the catalog names`);
    assert.match(receipt.client.commit, /^[0-9a-f]{7,40}$/, `${entry.id}: client commit`);
  }
  const ids = new Set(catalog.connections.map(entry => entry.id));
  for (const receipt of receipts.values()) {
    assert.ok(ids.has(receipt.id), `${receipt.id}: receipt without a catalog entry`);
    assert.equal(receipt.verdict, 'qualified', `${receipt.id}: only a pass keeps a full receipt`);
  }
  for (const id of rows.keys()) assert.ok(ids.has(id), `${id}: table row without a catalog entry`);
  const listed = new Set(catalog.connections.map(entry => entry.url));
  for (const row of checks.left_out) assert.ok(!listed.has(row.url), `${row.registry}: both listed and left out`);
});

test('a stale invalid issuer cannot be written back to either qualification table', t => {
  const folder = temporary(t);
  for (const table of ['listed', 'left_out']) {
    const checks = { listed: [], left_out: [], [table]: [{ issuer: 'https://auth.example/?api_key=fixture' }] };
    assert.throws(() => writeChecks(folder, checks), { message: 'Refusing to record an invalid issuer' });
  }
});
