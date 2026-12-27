import assert from 'node:assert/strict';
import test from 'node:test';
import { openReads, preflightEntry, publicHttps, rpcReply } from '../scripts/connection-preflight.mjs';

// A made-up network: `routes` maps "METHOD url" or a url to a handler.
function network(t, routes) {
  const seen = [];
  const busy = new Map();
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const { host } = new URL(url);
    busy.set(host, (busy.get(host) ?? 0) + 1);
    seen.push({ method, url, headers, body: body && JSON.parse(body), atOnce: busy.get(host) });
    await new Promise(resolve => setTimeout(resolve, 2));
    busy.set(host, busy.get(host) - 1);
    const handler = routes[`${method} ${url}`] ?? routes[url];
    if (!handler) return at(new Response('', { status: 404 }), url);
    const answer = typeof handler === 'function' ? handler(body && JSON.parse(body), seen) : handler;
    if (answer instanceof Error) throw answer;
    return answer instanceof Response ? answer : json(answer);
  };
  return seen;
}
const json = (value, init = {}) => new Response(JSON.stringify(value), { status: 200, ...init, headers: { 'content-type': 'application/json', ...init.headers } });
const at = (response, url) => Object.defineProperty(response, 'url', { value: url });

const MCP = 'https://mcp.acme.com/mcp';
const tools = [{ name: 'list_parts', annotations: { readOnlyHint: true }, inputSchema: { type: 'object' } }];
const server = (options = {}) => message => {
  const reply = result => at(json({ jsonrpc: '2.0', id: message.id, result }), options.url ?? MCP);
  if (message.method === 'initialize') return reply({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'acme' } });
  if (message.method === 'tools/list') return reply({ tools: options.tools ?? tools });
  if (message.method === 'server/discover') return at(json({ jsonrpc: '2.0', id: message.id, result: { supportedVersions: ['2026-07-28'] } }), MCP);
  return at(new Response(null, { status: 202 }), MCP);
};
const closed = (headers = {}) => () => at(new Response('', { status: 401, headers }), MCP);
const RESOURCE = 'https://mcp.acme.com/.well-known/oauth-protected-resource/mcp';
const ISSUER = 'https://auth.acme.com/.well-known/oauth-authorization-server';
const issuer = (extra = {}) => ({ issuer: 'https://auth.acme.com', authorization_endpoint: 'https://auth.acme.com/authorize', token_endpoint: 'https://auth.acme.com/token', code_challenge_methods_supported: ['S256'], ...extra });
const signIn = (meta, resource = { resource: MCP, authorization_servers: ['https://auth.acme.com'] }) => ({ [`POST ${MCP}`]: closed(), [RESOURCE]: resource, [ISSUER]: meta });
const look = () => preflightEntry({ id: 'acme', url: MCP });

test('an open server is read without an account and its tools are kept', async t => {
  const seen = network(t, { [`POST ${MCP}`]: server() });
  const found = await look();
  assert.equal(found.answer, 'open');
  assert.equal(found.route, undefined);
  assert.deepEqual(found.supported_versions, ['2026-07-28']);
  assert.deepEqual(openReads(found.tools), ['list_parts']);
  assert.ok(!seen.some(call => call.body?.method === 'tools/call'), 'no tool is called');
});

test('an event stream that stays open is read as soon as the answer arrives', async t => {
  network(t, { [`POST ${MCP}`]: message => {
    const whole = server()(message);
    if (!message.id) return whole;
    const text = new ReadableStream({ async start(controller) {
      controller.enqueue(new TextEncoder().encode(': hello\n\n'));
      controller.enqueue(new TextEncoder().encode(`event: message\ndata: ${await whole.text()}\n\n`));
    } });
    return at(new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } }), MCP);
  } });
  assert.equal((await look()).answer, 'open');
});

for (const [name, meta, route] of [
  ['a hosted client document and registration', { client_id_metadata_document_supported: true, registration_endpoint: 'https://auth.acme.com/register' }, 'both'],
  ['a hosted client document', { client_id_metadata_document_supported: true }, 'document'],
  ['registration', { registration_endpoint: 'https://auth.acme.com/register' }, 'registration'],
  ['only apps the vendor registered', {}, 'registered-apps'],
]) {
  test(`a sign-in that takes ${name} is recorded as ${route}`, async t => {
    const seen = network(t, signIn(issuer(meta)));
    const found = await look();
    assert.deepEqual([found.answer, found.route, found.issuer], ['sign-in', route, 'https://auth.acme.com']);
    assert.ok(!seen.some(call => call.url.endsWith('/register') || call.url.endsWith('/authorize')), 'nothing is registered and nobody is signed in');
  });
}

test('sign-in details a careful client refuses are not a way in', async t => {
  const detail = async routes => { network(t, routes); const found = await look(); assert.deepEqual([found.answer, found.route], ['sign-in', 'unusable']); return found.detail; };
  const good = issuer({ registration_endpoint: 'https://auth.acme.com/register' });
  assert.match(await detail(signIn(good, { resource: 'https://mcp.other.example/mcp', authorization_servers: ['https://auth.acme.com'] })), /are for https:\/\/mcp\.other\.example/);
  assert.match(await detail(signIn({ ...good, issuer: 'https://login.other.example' })), /calls itself https:\/\/login\.other\.example/);
  assert.match(await detail(signIn({ ...good, code_challenge_methods_supported: ['plain'] })), /PKCE with S256/);
  assert.match(await detail(signIn({ ...good, token_endpoint: 'http://auth.acme.com/token' })), /not public https/);
  assert.match(await detail(signIn({ ...good, token_endpoint: 'https://localhost/token' })), /not public https/);
  assert.match(await detail({ [`POST ${MCP}`]: closed(), 'https://mcp.acme.com/.well-known/oauth-authorization-server': good }), /before June 2025/);
});

test('only a named public https host is contacted', () => {
  assert.ok(publicHttps('https://mcp.acme.com/mcp'));
  for (const address of ['http://mcp.acme.com', 'https://localhost/mcp', 'https://127.0.0.1/mcp', 'https://[::1]/mcp', 'https://auth.internal/', 'https://user:pass@mcp.acme.com/', 'https://mcp.acme.com/#x', 'nonsense']) assert.ok(!publicHttps(address), address);
});

test('the address in the challenge is tried first, and the root is a fallback', async t => {
  const meta = issuer({ registration_endpoint: 'https://auth.acme.com/register' });
  network(t, { [`POST ${MCP}`]: closed({ 'www-authenticate': 'Bearer resource_metadata="https://mcp.acme.com/about-sign-in"' }), 'https://mcp.acme.com/about-sign-in': { resource: MCP, authorization_servers: ['https://auth.acme.com'] }, [ISSUER]: meta });
  assert.equal((await look()).route, 'registration');
  network(t, { [`POST ${MCP}`]: closed(), 'https://mcp.acme.com/.well-known/oauth-protected-resource': { resource: 'https://mcp.acme.com', authorization_servers: ['https://auth.acme.com'] }, [ISSUER]: meta });
  assert.equal((await look()).route, 'registration', 'details for the whole host cover the server under it');
});

test('a locked server with no sign-in details is told apart from a silent one', async t => {
  network(t, { [`POST ${MCP}`]: closed() });
  assert.deepEqual((({ answer, route }) => [answer, route])(await look()), ['sign-in', 'undeclared']);
  network(t, {});
  assert.deepEqual((({ answer, detail }) => [answer, detail])(await look()), ['none', 'HTTP 404, not an MCP answer']);
  network(t, { [`POST ${MCP}`]: () => at(new Response('<html>Checking your browser</html>', { status: 403, headers: { 'content-type': 'text/html' } }), MCP) });
  assert.equal((await look()).answer, 'refused');
  network(t, { [`POST ${MCP}`]: server({ tools: [] }) });
  assert.deepEqual((({ answer, detail }) => [answer, detail])(await look()), ['none', 'connects but lists no tools']);
  network(t, { [`POST ${MCP}`]: server({ url: 'https://parked.example/mcp' }) });
  assert.deepEqual((({ answer, detail }) => [answer, detail])(await look()), ['none', 'redirects to https://parked.example']);
});

test('one retry, then the reason is recorded', async t => {
  const failure = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  let seen = network(t, { [`POST ${MCP}`]: () => failure });
  assert.deepEqual((({ answer, detail }) => [answer, detail])(await look()), ['none', 'ENOTFOUND']);
  assert.equal(seen.length, 2);
  let calls = 0;
  seen = network(t, { [`POST ${MCP}`]: message => { calls += 1; return calls === 1 ? at(new Response('', { status: 503, headers: { 'retry-after': '0' } }), MCP) : server()(message); } });
  assert.equal((await look()).answer, 'open');
});

test('a tool that takes a password is reported', async t => {
  network(t, { [`POST ${MCP}`]: server({ tools: [...tools, { name: 'login', inputSchema: { required: ['email', 'password'] } }] }) });
  assert.equal((await look()).takes_secret, 'login');
  network(t, { [`POST ${MCP}`]: server({ tools: [{ name: 'press', inputSchema: { required: ['key'] } }] }) });
  assert.equal((await look()).takes_secret, undefined, 'a keyboard key is not a secret');
});

test('a host gets one request at a time, from a client that says only what it is', async t => {
  const other = 'https://mcp.acme.com/other';
  const seen = network(t, { [`POST ${MCP}`]: server(), [`POST ${other}`]: server() });
  await Promise.all([preflightEntry({ id: 'acme', url: MCP }), preflightEntry({ id: 'other', url: other })]);
  assert.ok(seen.length > 8);
  assert.ok(seen.every(call => call.atOnce === 1));
  assert.ok(seen.every(call => call.headers['User-Agent'] === 'mcp-preflight/0.1' && !call.headers.Authorization));
  assert.deepEqual(seen.find(call => call.body?.method === 'initialize').body.params.clientInfo, { name: 'mcp-preflight', version: '0.1' });
});

test('the reads a runner may try are marked read-only, need nothing and change nothing', () => {
  const tool = (name, annotations, required) => ({ name, annotations, inputSchema: { required } });
  const safe = { readOnlyHint: true };
  assert.deepEqual(openReads([tool('list_my_orders', safe), tool('search', safe, ['query']), tool('get_parts', safe), tool('unmarked'), tool('says_no', { readOnlyHint: false }),
    tool('delete_all', safe), tool('startTrial', safe), tool('odd', { readOnlyHint: true, destructiveHint: true })]), ['get_parts', 'list_my_orders'], 'the one that needs no account comes first');
});

test('answers are matched to the request they belong to', () => {
  assert.equal(rpcReply('data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: {"jsonrpc":"2.0","id":7,"result":{"ok":true}}\n\n', 7).result.ok, true);
  assert.equal(rpcReply('{"jsonrpc":"2.0","id":3,"result":{}}', 7), null);
  assert.equal(rpcReply('{"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"no"}}', 7).error.message, 'no');
  assert.equal(rpcReply('<html></html>', 7), null);
});
