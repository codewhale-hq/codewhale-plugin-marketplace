import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { registrable } from '../scripts/connection-preflight.mjs';
import { candidate, CATEGORIES, cleanName, cleanSummary, judge, listing, proposeId, readRegistry, readReview } from '../scripts/import-connections.mjs';
import { settle } from '../scripts/qualify-connections.mjs';

const OFFICIAL = 'io.modelcontextprotocol.registry/official';
const http = (url, headers) => ({ type: 'streamable-http', url, ...(headers ? { headers } : {}) });
const entry = (server = {}, official = {}) => ({
  server: { name: 'com.acme/mcp', title: 'Acme', description: 'Track parts and orders.', websiteUrl: 'https://acme.com/docs/mcp', remotes: [http('https://mcp.acme.com/mcp')], ...server },
  _meta: { [OFFICIAL]: { status: 'active', isLatest: true, ...official } },
});
const drop = (server, official) => judge(entry(server, official)).drop;

test("a vendor's own server at one fixed address is accepted", () => {
  assert.deepEqual(judge(entry()), { url: 'https://mcp.acme.com/mcp', domain: 'acme.com' });
  // A namespace on a subdomain still belongs to the same registered domain.
  assert.equal(judge(entry({ name: 'com.acme.mcp/server' })).url, 'https://mcp.acme.com/mcp');
  assert.equal(judge(entry({ name: 'uk.co.acme/mcp', remotes: [http('https://api.acme.co.uk/mcp')] })).domain, 'acme.co.uk');
  // An optional header is not a requirement.
  assert.equal(drop({ remotes: [http('https://mcp.acme.com/mcp', [{ name: 'X-Team', isRequired: false }])] }), undefined);
});

test('each rule that turns an entry away says which one it was', () => {
  assert.equal(drop({}, { status: 'deprecated' }), 'its latest version is not active');
  assert.equal(drop({}, { isLatest: false }), 'its latest version is not active');
  assert.equal(drop({ name: 'io.github.acme/mcp' }), 'published under a GitHub name, not a domain');
  assert.equal(drop({ remotes: [] }), 'no streamable HTTP address');
  assert.equal(drop({ remotes: [{ type: 'sse', url: 'https://mcp.acme.com/sse' }] }), 'no streamable HTTP address');
  assert.equal(drop({ remotes: [http('http://mcp.acme.com/mcp')] }), 'no fixed https address');
  assert.equal(drop({ remotes: [http('https://{region}.acme.com/mcp')] }), 'no fixed https address');
  assert.equal(drop({ remotes: [http('https://203.0.113.7/mcp')] }), 'no fixed https address');
  assert.equal(drop({ remotes: [http('https://mcp.acme.com/mcp', [{ name: 'Authorization', isRequired: true }])] }), 'needs a header');
  assert.equal(drop({ name: 'app.vercel.acme/mcp', remotes: [http('https://acme.vercel.app/mcp')] }), 'shared hosting');
  assert.equal(drop({ remotes: [http('https://acme.workers.dev/mcp')] }), 'shared hosting');
  assert.equal(drop({ remotes: [http('https://acme.fastmcp.app/mcp')] }), 'shared hosting');
  assert.equal(drop({ name: 'com.acme/test-mcp-server' }), 'looks like a test or a demo');
  assert.equal(drop({ remotes: [http('https://demo.acme.com/mcp')] }), 'looks like a test or a demo');
  assert.equal(drop({ remotes: [http('https://mcp.acme.com/sandbox/mcp')] }), 'looks like a test or a demo');
});

test('the main address wins over regional, foreign and test copies', () => {
  const several = [http('https://mcp.eu.acme.com/mcp'), http('https://acme-hosting.net/mcp'), http('https://staging.acme.com/mcp'), http('https://mcp.acme.com/mcp')];
  assert.equal(judge(entry({ remotes: several })).url, 'https://mcp.acme.com/mcp');
  assert.equal(judge(entry({ remotes: [http('https://mcp.eu.acme.com/mcp')] })).url, 'https://mcp.eu.acme.com/mcp', 'a vendor with only a regional address keeps it');
  assert.equal(judge(entry({ remotes: several }), 'https://mcp.eu.acme.com/mcp').url, 'https://mcp.eu.acme.com/mcp', 'the review can choose one of them');
  assert.equal(judge(entry(), 'https://elsewhere.example/mcp').drop, 'no streamable HTTP address', 'but only an address the entry lists');
});

test('a server on another domain needs a page of the vendor that names its host', async () => {
  const elsewhere = entry({ remotes: [http('https://mcp.acmecdn.net/mcp')] });
  assert.equal(judge(elsewhere).elsewhere, true);
  const page = text => async () => ({ status: 200, text });
  assert.equal((await candidate(elsewhere, { category: 'data' }, page('Connect to https://mcp.acmecdn.net/mcp'))).entry.url, 'https://mcp.acmecdn.net/mcp');
  assert.equal((await candidate(elsewhere, { category: 'data' }, page('Read about acmecdn.net'))).drop, 'runs on a domain its own pages do not name');
  // A page on somebody else's site proves nothing, whoever suggested it.
  const foreign = entry({ websiteUrl: 'https://blog.example/acme', remotes: [http('https://mcp.acmecdn.net/mcp')] });
  assert.equal((await candidate(foreign, { category: 'data', page: 'https://blog.example/acme' }, page('https://mcp.acmecdn.net/mcp'))).drop, 'runs on a domain its own pages do not name');
});

test('the docs link is a page of the vendor that answers', async () => {
  const seen = pages => async url => pages[url] ?? { status: 404, text: '' };
  const docs = async (server, pages, decision = {}) => (await candidate(entry(server), { category: 'data', ...decision }, seen(pages)));
  assert.equal((await docs({}, { 'https://acme.com/docs/mcp': { status: 200, text: '' } })).entry.docs, 'https://acme.com/docs/mcp');
  assert.equal((await docs({}, { 'https://acme.com/docs/mcp': { status: 403, text: '' } })).entry.docs, 'https://acme.com/docs/mcp', 'a page that refuses robots is still there');
  assert.equal((await docs({}, { 'https://acme.com/': { status: 200, text: '' } })).entry.docs, 'https://acme.com/', 'a dead page falls back to the home page');
  assert.equal((await docs({}, {})).drop, 'no working page from the vendor');
  const home = { 'https://acme.com/': { status: 200, text: '' }, 'https://acme.com/mcp': { status: 200, text: 'About us' }, 'https://docs.acme.com/mcp': { status: 200, text: 'Add https://mcp.acme.com/mcp' } };
  assert.equal((await docs({ websiteUrl: 'https://acme.com/' }, home)).entry.docs, 'https://docs.acme.com/mcp', 'a page that names the server beats a home page');
  assert.equal((await docs({ websiteUrl: 'https://acme.com/' }, home, { docs: 'https://acme.com/' })).entry.docs, 'https://acme.com/', 'the review has the last word');
  const other = { 'https://docs.example/acme': { status: 200, text: 'Acme' } };
  assert.equal((await docs({ websiteUrl: 'https://docs.example/acme' }, other)).drop, 'no working page from the vendor');
  other['https://docs.example/acme'].text = 'Use https://mcp.acme.com/mcp';
  assert.equal((await docs({ websiteUrl: 'https://docs.example/acme' }, other)).entry.docs, 'https://docs.example/acme', 'another site counts when it names the server');
});

test('a candidate takes its text from the registry and its place from the review', async () => {
  const readPage = async () => ({ status: 200, text: '' });
  const { entry: made } = await candidate(entry(), { category: 'commerce', open: true, read: { tool: 'list_parts' } }, readPage);
  assert.deepEqual(made, { id: 'acme', name: 'Acme', url: 'https://mcp.acme.com/mcp', featured: false, category: 'commerce', summary: 'Track parts and orders.',
    docs: 'https://acme.com/docs/mcp', registry: 'com.acme/mcp', qualify: { read: { tool: 'list_parts' } }, open: true });
  const named = await candidate(entry({ title: undefined }), { category: 'commerce', id: 'acme-parts', name: 'Acme Parts', summary: 'Order parts.' }, readPage);
  assert.deepEqual([named.entry.id, named.entry.name, named.entry.summary], ['acme-parts', 'Acme Parts', 'Order parts.']);
  assert.equal((await candidate(entry({ title: undefined }), { category: 'commerce' }, readPage)).drop, 'no name or description');
  await assert.rejects(candidate(entry(), { category: 'gambling' }, readPage), /category "gambling"/);
});

test('names lose taglines and the words every entry could carry', () => {
  for (const [title, name] of [['Acme MCP Server', 'Acme'], ['Official Acme MCP', 'Acme'], ['Acme (Official)', 'Acme'], ['Acme: parts for everyone', 'Acme'],
    ['Acme — parts', 'Acme'], ['Acme.com', 'Acme.com'], ['Acme Remote MCP Server', 'Acme'], ['each::labs', 'each::labs'], ['Acme\u00ae \u{1F680}', 'Acme']]) assert.equal(cleanName(title), name, title);
  assert.ok(cleanName(`${'Long '.repeat(40)}`).length <= 80);
});

test('summaries keep what the service does and drop how it is reached', () => {
  for (const [text, name, summary] of [
    ['Official Acme MCP server. Track parts and orders. Hosted, no API key needed.', 'Acme', 'Track parts and orders.'],
    ["Acme's MCP server: track parts, orders and stock", 'Acme', 'Track parts, orders and stock.'],
    ['Track parts from any MCP-compatible AI assistant. OAuth sign-in.', 'Acme', 'Track parts.'],
    ['Track parts in Acme via OAuth.', 'Acme', 'Track parts in Acme.'],
    ['Track parts. Learn more at https://acme.com/mcp', 'Acme', 'Track parts.'],
    ['MCP observability: watch MCP server usage.', 'Acme', 'MCP observability: watch MCP server usage.'],
    ['See who opened a file. Signature requests too.', 'Acme', 'See who opened a file. Signature requests too.'],
    ['Official Acme MCP server. Sign in with OAuth, no API key needed.', 'Acme', ''],
  ]) assert.equal(cleanSummary(text, name), summary, text);
  const long = cleanSummary('word '.repeat(100), 'Acme');
  assert.ok(long.length <= 280 && long.endsWith('...'));
});

test('ids come from the domain, start with a letter and do not collide', () => {
  assert.equal(proposeId('com.acme/mcp'), 'acme');
  assert.equal(proposeId('com.21parts/mcp'), 'com-21parts');
  assert.equal(proposeId('uk.co.acme/mcp', new Set(['acme'])), 'acme-co-uk');
  assert.equal(registrable('a.b.acme.com.au'), 'acme.com.au');
  assert.equal(registrable('mcp.acme.io'), 'acme.io');
});

test('a checked candidate is listed only the way a person could connect to it', () => {
  const url = 'https://mcp.acme.com/mcp';
  const row = { id: 'acme', url, answer: 'sign-in' };
  const passed = { url, verdict: 'qualified', steps: { read: { tool: 'list_parts' } } };
  for (const route of ['document', 'registration', 'both']) assert.deepEqual(settle({ url }, null, { ...row, route }), { auth: 'oauth', status: 'needs-sign-in' });
  assert.equal(settle({ url }, null, { ...row, route: 'registered-apps' }).reason, 'only apps the vendor registered');
  assert.equal(settle({ url }, null, { ...row, route: 'unusable' }).reason, 'a sign-in our clients refuse');
  assert.equal(settle({ url }, null, { ...row, route: 'undeclared' }).reason, 'asks for a key, offers no sign-in');
  assert.equal(settle({ url }, null, { ...row, answer: 'none' }).reason, 'no answer');
  assert.equal(settle({ url }, null, { ...row, answer: 'refused' }).reason, 'turns automated reads away');
  // Open servers: one good read is not enough on its own; a person has to say so.
  const open = { ...row, answer: 'open' };
  assert.match(settle({ url }, passed, open).reason, /nobody has confirmed/);
  assert.deepEqual(settle({ url, open: true }, passed, open), { auth: 'none', status: 'qualified', read: { tool: 'list_parts' } });
  assert.deepEqual(settle({ url, open: true }, null, { ...open, run: 'needs-read' }), { auth: 'none', status: 'needs-read' });
  assert.equal(settle({ url, open: true }, null, { ...open, run: 'failed' }).reason, 'the client run failed');
  assert.equal(settle({ url }, null, { ...open, route: 'both', run: 'failed', detail: 'connect: session is closed' }).reason, 'the client run failed', 'signing in does not fix a client that cannot connect');
  assert.equal(settle({ url }, null, { ...open, route: 'both', run: 'failed', detail: 'connect: requires OAuth authentication' }).auth, 'oauth');
  assert.equal(settle({ url }, null, { ...open, run: 'failed', detail: 'connect: requires OAuth authentication' }).reason, 'asks for a key, offers no sign-in');
  assert.equal(settle({ url, open: true }, null, { ...open, answer: 'sign-in', route: 'undeclared' }).reason, 'asks for a key, offers no sign-in', 'a server that was open when someone looked');
  assert.equal(settle({ url, open: true }, null, open).reason, 'the client has not run it yet');
  assert.deepEqual(settle({ url }, passed, { ...open, route: 'both' }), { auth: 'oauth', status: 'needs-sign-in' }, 'a sign-in that is offered is used');
  assert.equal(settle({ url, open: true }, { ...passed, url: 'https://old.acme.com/mcp' }, { ...open, run: 'failed' }).reason, 'the client run failed', 'a receipt for another address does not count');
  assert.equal(settle({ url, open: true }, passed, { ...open, takes_secret: 'login' }).reason, 'asks for a password or key through a tool');
});

const script = fileURLToPath(new URL('../scripts/import-connections.mjs', import.meta.url));
function folder(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'import-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, value) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), typeof value === 'string' ? value : JSON.stringify(value)); };
  const read = name => JSON.parse(readFileSync(path.join(root, name), 'utf8'));
  const run = (command, ...extra) => execFileSync(process.execPath, [script, command, '--review', path.join(root, 'review.json'), '--catalog', path.join(root, 'catalog.json'),
    '--evidence', path.join(root, 'evidence'), '--work', path.join(root, 'work'), ...extra], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { root, write, read, run };
}

test('add lists what passed, records what did not, and leaves entries kept by hand alone', t => {
  const { write, read, run } = folder(t);
  const base = { featured: false, category: 'data', summary: 'Track parts.', docs: 'https://acme.com/' };
  const hand = { id: 'zeta', name: 'Zeta', url: 'https://mcp.zeta.example/mcp', auth: 'oauth', status: 'needs-sign-in', featured: true, category: 'dev', summary: 'Kept by hand.', docs: 'https://zeta.example/' };
  write('catalog.json', { version: 2, connections: [hand] });
  write('evidence/.keep', '');
  const review = { list: Object.fromEntries(['com.acme/mcp', 'example.beta/mcp', 'example.gone/mcp', 'example.later/mcp'].map(name => [name, { category: 'data' }])), skip: {} };
  write('review.json', review);
  write('work/catalog.json', { connections: [
    { id: 'beta', name: 'Beta', url: 'https://mcp.beta.example/mcp', registry: 'example.beta/mcp', ...base },
    { id: 'acme', name: 'Acme', url: 'https://mcp.acme.com/mcp', registry: 'com.acme/mcp', open: true, ...base },
    { id: 'gone', name: 'Gone', url: 'https://mcp.gone.example/mcp', registry: 'example.gone/mcp', ...base },
    { id: 'later', name: 'Later', url: 'https://mcp.later.example/mcp', registry: 'example.later/mcp', ...base },
  ] });
  write('work/checks.json', { schema: 'codewhale.connection-checks/1', checked_at: '2026-12-27T00:00:00.000Z', left_out: [], listed: [
    { id: 'beta', url: 'https://mcp.beta.example/mcp', answer: 'open', route: 'both', issuer: 'https://auth.beta.example', run: 'needs-read', detail: 'no read worked', since: '2026-12-27' },
    { id: 'acme', url: 'https://mcp.acme.com/mcp', answer: 'open', since: '2026-12-27' },
    { id: 'gone', url: 'https://mcp.gone.example/mcp', answer: 'none', detail: 'ENOTFOUND', since: '2026-12-27' },
  ] });
  write('work/acme.json', { schema: 'codewhale.connection-qualification/1', id: 'acme', url: 'https://mcp.acme.com/mcp', kind: 'live', verdict: 'qualified', steps: { read: { tool: 'list_parts' } } });
  const said = run('add');
  assert.match(said, /4 candidates, 2 listed, 2 left out/);
  assert.match(said, /1 {2}not checked yet/);
  const catalog = read('catalog.json');
  assert.deepEqual(catalog.connections.map(item => item.id), ['zeta', 'acme', 'beta'], 'kept by hand first, then imports by id');
  assert.deepEqual(catalog.connections[0], hand);
  assert.deepEqual(catalog.connections[1], { id: 'acme', name: 'Acme', url: 'https://mcp.acme.com/mcp', auth: 'none', status: 'qualified', featured: false, category: 'data',
    summary: 'Track parts.', docs: 'https://acme.com/', registry: 'com.acme/mcp', qualify: { read: { tool: 'list_parts' } } });
  assert.equal(catalog.connections[2].auth, 'oauth');
  assert.equal(read('evidence/acme.json').verdict, 'qualified', 'the full receipt moves with a qualified entry');
  const checks = read('evidence/checks.json');
  assert.deepEqual(checks.listed.map(row => row.id), ['acme', 'beta']);
  assert.equal(checks.listed[1].run, undefined, 'an entry listed with a sign-in keeps no finding from a run without one');
  assert.deepEqual(checks.left_out, [{ id: 'gone', registry: 'example.gone/mcp', url: 'https://mcp.gone.example/mcp', reason: 'no answer', detail: 'ENOTFOUND', since: '2026-12-27' }]);
  // Doing it again changes nothing.
  const before = JSON.stringify([read('catalog.json'), read('evidence/checks.json')]);
  run('add');
  assert.equal(JSON.stringify([read('catalog.json'), read('evidence/checks.json')]), before);
  // Moving a name to `skip` takes the entry and its evidence out.
  for (const name of ['com.acme/mcp', 'example.gone/mcp']) { delete review.list[name]; review.skip[name] = 'closed down'; }
  write('review.json', review);
  write('work/catalog.json', { connections: read('work/catalog.json').connections.filter(item => review.list[item.registry]) });
  assert.match(run('add'), /1 taken out: acme/);
  assert.deepEqual(read('catalog.json').connections.map(item => item.id), ['zeta', 'beta']);
  assert.throws(() => read('evidence/acme.json'), /ENOENT/);
  assert.deepEqual([read('evidence/checks.json').listed.length, read('evidence/checks.json').left_out.length], [1, 0]);
});

test('review sorts undecided names by what the rules say, and skips decided ones', t => {
  const { root, write, run } = folder(t);
  write('review.json', { list: { 'com.acme/mcp': { category: 'data' } }, skip: { 'com.beta/mcp': 'adult content' } });
  write('registry.jsonl', [entry(), entry({ name: 'com.beta/mcp' }), entry({ name: 'com.gamma/mcp', title: 'Gamma', remotes: [http('https://mcp.gamma.com/mcp')] }), entry({ name: 'io.github.delta/mcp' })].map(item => JSON.stringify(item)).join('\n'));
  const lines = run('review', '--registry', path.join(root, 'registry.jsonl')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines, [{ registry: 'com.gamma/mcp', id: 'gamma', name: 'Gamma', summary: 'Track parts and orders.', url: 'https://mcp.gamma.com/mcp', website: 'https://acme.com/docs/mcp' }]);
});

test('saved registry pages can be read plain, gzipped or as one file', t => {
  const { root, write } = folder(t);
  write('pages/1.json', { servers: [entry()] });
  writeFileSync(path.join(root, 'pages/2.json.gz'), gzipSync(JSON.stringify({ servers: [entry({ name: 'com.beta/mcp' })] })));
  assert.deepEqual([...readRegistry(path.join(root, 'pages'))].map(item => item.server.name), ['com.acme/mcp', 'com.beta/mcp']);
  write('registry.jsonl', `${JSON.stringify(entry())}\n\n`);
  assert.equal([...readRegistry(path.join(root, 'registry.jsonl'))].length, 1);
});

test('listing keeps the field order of the catalog', () => {
  const made = listing({ id: 'acme', name: 'Acme', url: 'https://mcp.acme.com/mcp', category: 'data', summary: 'Track parts.', docs: 'https://acme.com/', registry: 'com.acme/mcp', open: true }, { auth: 'oauth', status: 'needs-sign-in' });
  assert.deepEqual(Object.keys(made), ['id', 'name', 'url', 'auth', 'status', 'featured', 'category', 'summary', 'docs', 'registry']);
});
