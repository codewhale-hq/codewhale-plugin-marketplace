// What a remote MCP server says about itself without an account: whether it
// answers, whether it works without sign-in and, if not, which sign-in a new
// client can use. Public metadata only: nothing is registered, no tool is
// called, and a host gets one request at a time.
import { setTimeout as pause } from 'node:timers/promises';

const USER_AGENT = 'mcp-preflight/0.1';
const CLIENT = { name: 'mcp-preflight', version: '0.1' };
const HANDSHAKE_REVISION = '2025-11-25';
const REVISION = '2026-07-28';
const TIMEOUT_MS = 10_000;
const MAX_WAIT_MS = 5_000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_TOOL_PAGES = 10;
const MAX_ISSUERS = 3;
const RETRY = new Set([429, 500, 502, 503, 504]);

const turns = new Map();
export function inTurn(url, task) {
  const { host } = new URL(url);
  const turn = (turns.get(host) ?? Promise.resolve()).then(task);
  turns.set(host, turn.then(() => {}, () => {}));
  return turn;
}

async function readText(response, enough, limit) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (text.length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (enough?.(text)) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return text;
}

async function send(method, url, { headers = {}, body, enough, limit = MAX_BYTES, redirect = 'follow' } = {}) {
  try {
    const response = await fetch(url, { method, redirect, signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': USER_AGENT, ...headers }, body });
    return { status: response.status, headers: response.headers, url: response.url, text: await readText(response, enough, limit) };
  } catch (error) {
    const why = error.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000} seconds` : error.cause?.code ?? error.cause?.message ?? error.message;
    return { status: null, headers: new Headers(), url, text: '', error: String(why).slice(0, 120) };
  }
}

// One request, one retry, and never two at once for the same host.
export function request(method, url, options = {}) {
  return inTurn(url, async () => {
    const first = await send(method, url, options);
    if (options.retry === false || (first.status !== null && !RETRY.has(first.status))) return first;
    const asked = Number(first.headers.get('retry-after')) * 1000;
    await pause(asked > 0 ? Math.min(asked, MAX_WAIT_MS) : 1_000);
    return send(method, url, options);
  });
}

// Why a key must not be sent to this address, or null. Asked without the key:
// it is for the address in the catalog, not for one the server names.
export async function sendsAway(url) {
  if (!publicHttps(url)) return 'not a public https address';
  const { status, headers, error } = await request('POST', url, { redirect: 'manual',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: HANDSHAKE_REVISION, capabilities: {}, clientInfo: CLIENT } }) });
  if (status === null) return error;
  if (status < 300 || status > 399) return null;
  const location = headers.get('location');
  return `redirects to ${location && URL.canParse(location, url) ? new URL(location, url).origin : 'an address it does not give'}`;
}

// The JSON-RPC answer to request `id` in a plain or event-stream body.
export function rpcReply(text, id) {
  const bodies = [text];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n');
    if (data.trim()) bodies.push(data);
  }
  for (const body of bodies) {
    let messages;
    try { messages = [JSON.parse(body)].flat(); } catch { continue; }
    for (const message of messages) {
      if (message?.result && String(message.id) === String(id)) return message;
      if (message?.error && (message.id == null || String(message.id) === String(id))) return message;
    }
  }
  return null;
}

async function rpc(url, method, params, { id = 1, session, revision, modern = false, retry } = {}) {
  const response = await request('POST', url, { retry,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(revision ? { 'MCP-Protocol-Version': revision } : {}), ...(session ? { 'Mcp-Session-Id': session } : {}),
      ...(modern ? { 'Mcp-Method': method } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) }),
    enough: id === null ? undefined : text => rpcReply(text, id) !== null });
  return { ...response, reply: id === null ? null : rpcReply(response.text, id) };
}

const modernMeta = { _meta: { 'io.modelcontextprotocol/protocolVersion': REVISION,
  'io.modelcontextprotocol/clientInfo': CLIENT, 'io.modelcontextprotocol/clientCapabilities': {} } };

async function listTools(url, options) {
  const tools = [];
  let cursor;
  for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
    const params = { ...(options.modern ? modernMeta : {}), ...(cursor ? { cursor } : {}) };
    const { reply, status } = await rpc(url, 'tools/list', params, { ...options, id: 10 + page });
    if ([401, 403].includes(status)) options.refused = status;
    if (!Array.isArray(reply?.result?.tools)) return page ? tools : null;
    tools.push(...reply.result.tools);
    cursor = reply.result.nextCursor;
    if (!cursor) break;
  }
  return tools;
}

const list = value => (Array.isArray(value) ? value : []);
// A named https host: no address literal, no name that only works on one network.
export function publicHttps(value) {
  try {
    const url = new URL(value);
    const named = url.hostname.includes('.') && !/^[\d.]+$/.test(url.hostname) && !/\.(local|localhost|internal)$/.test(url.hostname);
    return url.protocol === 'https:' && named && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

// The part of a host name someone registered: `example.com`, `example.co.uk`.
export function registrable(host) {
  const labels = host.toLowerCase().split('.');
  const wide = labels.length > 2 && /^[a-z]{2}$/.test(labels.at(-1)) && /^(ac|co|com|edu|go|gob|gov|gouv|gv|ltd|me|ne|net|nom|or|org|plc|sch)$/.test(labels.at(-2));
  return labels.slice(wide ? -3 : -2).join('.');
}

function wellKnown(url, suffix, { root = true, append = false } = {}) {
  const tail = url.pathname.replace(/\/+$/, '');
  return [
    ...(tail ? [`${url.origin}/.well-known/${suffix}${tail}`] : []),
    ...(tail && append ? [`${url.origin}${tail}/.well-known/${suffix}`] : []),
    ...(root ? [`${url.origin}/.well-known/${suffix}`] : []),
  ];
}

// The first document that passes `accept`; `other` is the first that did not.
async function firstJson(urls, accept) {
  let other = null;
  for (const url of new Set(urls)) {
    if (!publicHttps(url)) continue;
    const response = await request('GET', url, { headers: { Accept: 'application/json' } });
    if (response.status !== 200) continue;
    let json;
    try { json = JSON.parse(response.text); } catch { continue; }
    if (!json || typeof json !== 'object') continue;
    if (accept(json)) return { url, json, other };
    other ??= json;
  }
  return { url: null, json: null, other };
}

export function coversServer(resource, server) {
  let named;
  try { named = new URL(resource); } catch { return false; }
  const prefix = `${named.pathname.replace(/\/+$/, '')}/`;
  return named.origin === server.origin && !named.hash && `${server.pathname.replace(/\/+$/, '')}/`.startsWith(prefix);
}

// RFC 8414 §2. Issuer identifiers cannot have a query or fragment.
// Reject the entire identifier. Stripping parameters would change its identity.
export function validIssuer(value) {
  return typeof value === 'string' && !/[?#]/.test(value) && publicHttps(value);
}

function sameIssuer(published, listed) {
  const bare = value => (/^https:\/\/[^/?#]+\/$/.test(value) ? value.slice(0, -1) : value);
  return validIssuer(published) && bare(published) === bare(listed);
}

// The rules a careful client applies before it sends anyone to a sign-in page
// (MCP authorization, RFC 9728, RFC 8414): the details must be for this
// address, come from the issuer they name, and offer PKCE with S256.
export async function signInRoute(serverUrl, advertised) {
  const server = new URL(serverUrl);
  const resource = await firstJson([...(advertised ? [advertised] : []), ...wellKnown(server, 'oauth-protected-resource')],
    doc => coversServer(doc.resource, server) && list(doc.authorization_servers).length > 0);
  if (!resource.json) {
    if (resource.other) {
      const named = resource.other.resource;
      if (named && !coversServer(named, server)) {
        const detail = validIssuer(named) ? `its sign-in details are for ${named.slice(0, 80)}` : 'its sign-in details name an invalid resource';
        return { route: 'unusable', detail };
      }
      return { route: 'unusable', detail: 'its sign-in details name no sign-in service' };
    }
    const old = await firstJson(wellKnown(new URL(server.origin), 'oauth-authorization-server'), doc => Boolean(doc.token_endpoint));
    return old.json ? { route: 'unusable', detail: 'publishes sign-in details only where clients looked before June 2025' } : { route: 'undeclared' };
  }
  const found = validIssuer(resource.url) ? { resource_metadata: resource.url } : {};
  let why = 'its sign-in service publishes no details';
  for (const listed of list(resource.json.authorization_servers).filter(publicHttps).slice(0, MAX_ISSUERS)) {
    if (!validIssuer(listed)) {
      why = 'its sign-in service lists an invalid issuer';
      continue;
    }
    const issuer = new URL(listed);
    const root = issuer.pathname === '/';
    const { json: meta, other } = await firstJson([...wellKnown(issuer, 'oauth-authorization-server', { root }),
      ...wellKnown(issuer, 'openid-configuration', { root, append: true })], doc => sameIssuer(doc.issuer, listed));
    if (!meta) {
      if (other && !validIssuer(other.issuer)) why = 'its sign-in service returned an invalid issuer';
      else if (other) why = `its sign-in service calls itself ${String(other.issuer).slice(0, 80)}, not ${listed.slice(0, 80)}`;
      continue;
    }
    Object.assign(found, { issuer: meta.issuer, revocation_endpoint: Boolean(meta.revocation_endpoint),
      issuer_in_response: meta.authorization_response_iss_parameter_supported === true });
    if (!list(meta.code_challenge_methods_supported).includes('S256')) return { ...found, route: 'unusable', detail: 'its sign-in does not offer PKCE with S256' };
    if (!publicHttps(meta.authorization_endpoint) || !publicHttps(meta.token_endpoint)) return { ...found, route: 'unusable', detail: 'its sign-in endpoints are not public https addresses' };
    const document = meta.client_id_metadata_document_supported === true;
    const registration = publicHttps(meta.registration_endpoint);
    return { ...found, route: document && registration ? 'both' : document ? 'document' : registration ? 'registration' : 'registered-apps' };
  }
  return { ...found, route: 'unusable', detail: why };
}

const site = url => registrable(new URL(url).hostname);
const challenged = response => response.headers.get('cf-mitigated') === 'challenge'
  || ([403, 429, 503].includes(response.status) && /text\/html/.test(response.headers.get('content-type') ?? '') && !response.headers.get('www-authenticate'));

// answer: open     lists its tools without an account; `route`, if there is one,
//                  says how to sign in for the tools that want it
//         sign-in  asks for one; `route` says how a new client can get in:
//                  document, registration, both, or none of those
//                  (registered-apps, undeclared, unusable)
//         refused  turns automated reads away, so nothing is known
//         none     no MCP server answered
// refuses: the 401 or 403 it gave a caller without an account, which is as far
//          as a server that takes a key can be checked without one
export async function preflightEntry(entry) {
  const out = { id: entry.id, url: entry.url };
  const hello = await rpc(entry.url, 'initialize', { protocolVersion: HANDSHAKE_REVISION, capabilities: {}, clientInfo: CLIENT });
  out.http_status = hello.status;
  if (hello.status === null) return { ...out, answer: 'none', detail: hello.error };
  if (site(hello.url) !== site(entry.url) || !hello.url.startsWith('https:')) return { ...out, answer: 'none', detail: `redirects to ${new URL(hello.url).origin}` };

  const started = hello.reply?.result;
  let tools = null;
  if ([401, 403].includes(hello.status) && !challenged(hello)) out.refuses = hello.status;
  if (hello.status !== 401) {
    const about = (await rpc(entry.url, 'server/discover', modernMeta, { revision: REVISION, modern: true, id: 2 })).reply?.result;
    if (about) out.supported_versions = list(about.supportedVersions);
    if (started) {
      const session = hello.headers.get('mcp-session-id') ?? undefined;
      const options = { session, revision: started.protocolVersion };
      Object.assign(out, { protocol_version: started.protocolVersion ?? null, server: started.serverInfo?.title ?? started.serverInfo?.name ?? null,
        server_capabilities: Object.keys(started.capabilities ?? {}).sort() });
      await rpc(entry.url, 'notifications/initialized', undefined, { ...options, id: null, retry: false });
      tools = await listTools(entry.url, options);
      if (!tools && options.refused) out.refuses = options.refused;
      if (session) await request('DELETE', entry.url, { retry: false, headers: { 'Mcp-Session-Id': session, 'MCP-Protocol-Version': started.protocolVersion } });
    } else if (about) {
      tools = await listTools(entry.url, { revision: REVISION, modern: true });
    }
  }

  const way = await signInRoute(entry.url, hello.headers.get('www-authenticate')?.match(/resource_metadata="?([^",\s]+)/)?.[1]);
  const usable = USABLE_ROUTES.has(way.route);
  if (tools?.length) {
    const taker = tools.find(tool => list(tool.inputSchema?.required).some(name => SECRET.test(words(name))));
    return { ...out, answer: 'open', tools, ...(way.route === 'undeclared' ? {} : { ...way, detail: undefined }), ...(taker ? { takes_secret: taker.name } : {}) };
  }
  const asks = started || [400, 401, 403, 406].includes(hello.status) || hello.reply?.error;
  if (asks && (usable || way.route === 'registered-apps' || (way.route === 'unusable' && !challenged(hello)))) return { ...out, answer: 'sign-in', ...way };
  if (challenged(hello)) return { ...out, answer: 'refused', detail: `HTTP ${hello.status} to an automated read` };
  if (out.refuses || hello.status === 401 || (hello.status === 403 && asks)) return { ...out, answer: 'sign-in', ...way };
  return { ...out, answer: 'none', detail: started ? 'connects but lists no tools' : `HTTP ${hello.status}, not an MCP answer` };
}

export const USABLE_ROUTES = new Set(['document', 'registration', 'both']);

// A credential typed into a tool passes through the model.
const SECRET = /^(password|passwd|passcode|secret|client_secret|api_key|access_token|private_key|card_number|cvv|ssn)$/;
const CHANGES = /(^|_)(create|update|delete|remove|set|send|add|write|post|publish|start|stop|run|execute|login|logout|sign|signup|register|connect|authorize|authenticate|subscribe|buy|pay|order|book|checkout|reset|cancel|submit|upload|enable|disable|generate|invite|open|install)(_|$)/;
const PERSONAL = /(^|_)(me|my|whoami|account|accounts|profile|user|users|balance|usage|credits?|billing|quota|workspaces?|organizations?|orgs?|teams?|sessions?|auth|projects?|keys?|history|saved|inbox)(_|$)/;
const words = name => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();

// Reads the runner may try when an entry names none: the server marks the tool
// read-only, it needs no arguments, and its name does not say otherwise.
// Tools that sound like they need an account come last.
export function openReads(tools) {
  return tools
    .filter(tool => tool?.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true && list(tool.inputSchema?.required).length === 0 && !CHANGES.test(words(tool.name)))
    .map(tool => ({ name: tool.name, rank: (PERSONAL.test(words(tool.name)) ? 2 : 0) + (Object.keys(tool.inputSchema?.properties ?? {}).length ? 1 : 0) }))
    .sort((left, right) => left.rank - right.rank)
    .map(tool => tool.name);
}
