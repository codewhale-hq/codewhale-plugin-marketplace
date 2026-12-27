#!/usr/bin/env node
// Qualify catalog connections through the real Codewhale client.
//
//   preflight   read each endpoint's public MCP and OAuth metadata; sends no credential
//   run         connect, list tools, one read, restart, revoke, in an isolated profile
//   report      summarize the receipts on disk
//   apply       write each entry's status into the catalog from its receipt
//
// A receipt records what ran. `kind` is `live` for a vendor's real endpoint and
// `fixture` for a local test server; a fixture pass never qualifies a vendor entry.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RECEIPT_SCHEMA = 'codewhale.connection-qualification/1';
export const STEPS = ['connect', 'list_tools', 'read', 'restart', 'revoke'];
export const STATUSES = ['qualified', 'failed', 'needs-sign-in', 'needs-read', 'documented'];
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const USER_AGENT = 'mcp-preflight/0.1';

function parseArgs(argv) {
  const options = { only: null, codewhale: 'codewhale', catalog: path.join(ROOT, 'connections/catalog.json'),
    out: path.join(ROOT, 'connections/qualification'), home: null, signIn: false, kind: 'live', suiteOut: null, timeout: 120 };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => { i += 1; if (i >= argv.length) throw new Error(`${arg} needs a value`); return argv[i]; };
    if (arg === '--only') options.only = new Set(value().split(','));
    else if (arg === '--codewhale') options.codewhale = value();
    else if (arg === '--catalog') options.catalog = path.resolve(value());
    else if (arg === '--out') options.out = path.resolve(value());
    else if (arg === '--home') options.home = path.resolve(value());
    else if (arg === '--suite-out') options.suiteOut = path.resolve(value());
    else if (arg === '--kind') options.kind = value();
    else if (arg === '--timeout') options.timeout = Number(value());
    else if (arg === '--sign-in') options.signIn = true;
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else rest.push(arg);
  }
  if (!['live', 'fixture'].includes(options.kind)) throw new Error('--kind must be live or fixture');
  return { command: rest[0] ?? 'report', options };
}

export function loadCatalog(file) {
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(catalog.connections)) throw new Error(`${file}: no connections array`);
  return catalog;
}

function selected(catalog, only) {
  const entries = catalog.connections.filter(entry => !only || only.has(entry.id));
  if (only) for (const id of only) if (!entries.some(entry => entry.id === id)) throw new Error(`no catalog entry ${id}`);
  return entries;
}

async function http(method, url, { body, headers = {} } = {}) {
  try {
    const response = await fetch(url, { method, redirect: 'follow', signal: AbortSignal.timeout(25_000),
      headers: { 'User-Agent': USER_AGENT, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, headers: response.headers, text: await response.text() };
  } catch (error) {
    return { status: null, headers: new Headers(), text: `${error.name}: ${error.message}` };
  }
}

function rpcResult(response) {
  let text = response.text;
  if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
    text = text.split('\n').find(line => line.startsWith('data:'))?.slice(5) ?? '';
  }
  try { return JSON.parse(text).result ?? null; } catch { return null; }
}

function wellKnown(base, suffix) {
  const url = new URL(base);
  const tail = url.pathname.replace(/\/+$/, '');
  const urls = [];
  if (tail) urls.push(`${url.origin}/.well-known/${suffix}${tail}`);
  urls.push(`${url.origin}/.well-known/${suffix}`);
  if (tail && suffix === 'openid-configuration') urls.push(`${url.origin}${tail}/.well-known/${suffix}`);
  return urls;
}

async function firstJson(urls) {
  for (const url of urls) {
    const response = await http('GET', url, { headers: { Accept: 'application/json' } });
    if (response.status === 200) {
      try { return { url, json: JSON.parse(response.text) }; } catch { /* try the next location */ }
    }
  }
  return null;
}

export async function preflightEntry(entry) {
  const out = { id: entry.id, url: entry.url, declared_auth: entry.auth };
  const mcp = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const first = await http('POST', entry.url, { headers: mcp, body: { jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'mcp-preflight', version: '0.1' } } } });
  out.http_status = first.status;
  if (first.status === null) return { ...out, sign_in: 'unreachable', error: first.text.slice(0, 200) };
  const challenge = first.headers.get('www-authenticate');
  const advertised = challenge?.match(/resource_metadata="?([^",\s]+)/)?.[1];
  if (first.status === 200) {
    const result = rpcResult(first) ?? {};
    out.protocol_version = result.protocolVersion ?? null;
    out.server = result.serverInfo?.name ?? null;
    out.server_capabilities = Object.keys(result.capabilities ?? {}).sort();
  }
  const identity = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'mcp-preflight', version: '0.1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
  const discover = await http('POST', entry.url, { headers: { ...mcp, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' },
    body: { jsonrpc: '2.0', id: 'discover-1', method: 'server/discover', params: { _meta: identity } } });
  out.discover_status = discover.status;
  out.supported_versions = rpcResult(discover)?.supportedVersions ?? null;
  const prm = await firstJson([...(advertised ? [advertised] : []), ...wellKnown(entry.url, 'oauth-protected-resource')]);
  if (prm) {
    out.protected_resource_metadata = prm.url;
    out.authorization_servers = prm.json.authorization_servers ?? [];
  }
  const issuer = out.authorization_servers?.[0] ?? ([401, 403].includes(first.status) ? new URL(entry.url).origin : null);
  if (issuer) {
    const meta = await firstJson([...wellKnown(issuer, 'oauth-authorization-server'), ...wellKnown(issuer, 'openid-configuration')]);
    if (meta) {
      out.issuer = meta.json.issuer ?? issuer;
      out.client_id_metadata_document = Boolean(meta.json.client_id_metadata_document_supported);
      out.dynamic_registration = Boolean(meta.json.registration_endpoint);
      out.pkce_s256 = (meta.json.code_challenge_methods_supported ?? []).includes('S256');
      out.revocation_endpoint = Boolean(meta.json.revocation_endpoint);
    }
  }
  if (first.status === 200) out.sign_in = 'none';
  else if (out.client_id_metadata_document) out.sign_in = 'client-id-metadata-document';
  else if (out.dynamic_registration) out.sign_in = 'dynamic-registration';
  else if (out.issuer) out.sign_in = 'pre-registered-client';
  else out.sign_in = 'unknown';
  return out;
}

function cli(options, home, args, { inherit = false, timeout } = {}) {
  const started = Date.now();
  const result = spawnSync(options.codewhale, [...(options.codewhalePrefix ?? []), ...args], {
    env: { ...process.env, CODEWHALE_HOME: home, NO_COLOR: '1' },
    encoding: 'utf8', timeout: (timeout ?? options.timeout) * 1000, maxBuffer: 64 * 1024 * 1024,
    stdio: inherit ? ['inherit', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
  });
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', ms: Date.now() - started,
    failed: result.status !== 0 || Boolean(result.error), error: result.error?.message };
}

const tail = (text, length = 240) => text.trim().split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, length);

function parseJson(text) {
  const start = text.search(/[\[{]/);
  if (start < 0) return null;
  try { return JSON.parse(text.slice(start)); } catch { return null; }
}

function clientIdentity(options, home) {
  const version = cli(options, home, ['--version']);
  const match = version.stdout.match(/codewhale\s+(\S+)(?:\s+\(([0-9a-f]+)\))?/);
  if (version.failed || !match) throw new Error(`cannot run ${options.codewhale} --version: ${version.error ?? tail(version.stderr)}`);
  return { name: 'codewhale', version: match[1], commit: match[2] ?? null, os: `${os.platform()}-${os.arch()}` };
}

function listTools(options, home, id) {
  const run = cli(options, home, ['mcp', 'tools', id, '--json']);
  const tools = parseJson(run.stdout);
  return { run, names: Array.isArray(tools) ? tools.map(tool => tool.name).sort() : null };
}

export function qualifyEntry(entry, options, home, client) {
  const steps = {};
  const receipt = { schema: RECEIPT_SCHEMA, id: entry.id, url: entry.url, kind: options.kind, ran_at: new Date().toISOString(),
    client, sign_in: entry.auth, steps, verdict: 'failed' };
  const skipRest = (from, detail) => {
    for (const step of STEPS.slice(STEPS.indexOf(from))) steps[step] ??= { result: 'not-run', detail };
  };
  const cleanup = () => cli(options, home, ['mcp', 'remove', entry.id]);

  if (entry.auth === 'oauth' && !options.signIn) {
    skipRest('connect', 'needs an interactive sign-in; rerun with --sign-in');
    receipt.verdict = 'needs-sign-in';
    return receipt;
  }
  if (entry.auth === 'bearer' && !process.env[entry.env]) {
    skipRest('connect', `set ${entry.env} in this shell to qualify; the value is never written down`);
    receipt.verdict = 'needs-sign-in';
    return receipt;
  }

  const add = cli(options, home, ['mcp', 'add', entry.id, '--url', entry.url,
    ...(entry.auth === 'bearer' ? ['--bearer-token-env-var', entry.env] : [])]);
  if (add.failed) {
    steps.connect = { result: 'fail', ms: add.ms, detail: `add: ${add.error ?? tail(add.stderr || add.stdout)}` };
    skipRest('list_tools', 'connect failed');
    return receipt;
  }
  if (entry.auth === 'oauth') {
    console.error(`\n== ${entry.name}: sign in when the browser opens. Use an account you are happy to test with. ==`);
    const login = cli(options, home, ['mcp', 'login', entry.id], { inherit: true, timeout: 600 });
    if (login.failed) {
      steps.connect = { result: 'fail', ms: login.ms, detail: `login exited ${login.code ?? login.error}` };
      skipRest('list_tools', 'sign-in failed');
      cleanup();
      return receipt;
    }
  }
  const connect = cli(options, home, ['mcp', 'connect', entry.id]);
  const connected = !connect.failed && /connected/i.test(connect.stdout + connect.stderr);
  steps.connect = { result: connected ? 'pass' : 'fail', ms: connect.ms, detail: tail(connect.stdout || connect.stderr) };
  if (!connected) {
    skipRest('list_tools', 'connect failed');
    cleanup();
    return receipt;
  }

  const first = listTools(options, home, entry.id);
  steps.list_tools = first.names?.length
    ? { result: 'pass', ms: first.run.ms, tools: first.names.length }
    : { result: 'fail', ms: first.run.ms, detail: tail(first.run.stderr || first.run.stdout) || 'no tools listed' };

  const read = entry.qualify?.read;
  if (!read) {
    steps.read = { result: 'not-run', detail: 'the catalog entry defines no qualify.read call' };
  } else if (first.names && !first.names.includes(read.tool)) {
    steps.read = { result: 'fail', tool: read.tool, detail: 'the server does not list this tool' };
  } else {
    const call = cli(options, home, ['mcp', 'call', entry.id, read.tool, JSON.stringify(read.arguments ?? {}), '--json']);
    const payload = parseJson(call.stdout);
    const text = (payload?.content ?? []).map(part => part.text ?? '').join('\n');
    const bytes = Buffer.byteLength(text || JSON.stringify(payload?.structuredContent ?? ''));
    const ok = !call.failed && payload && !payload.isError && bytes > 2 && (!read.expect || text.toLowerCase().includes(read.expect.toLowerCase()));
    steps.read = ok
      ? { result: 'pass', ms: call.ms, tool: read.tool, bytes }
      : { result: 'fail', ms: call.ms, tool: read.tool,
          detail: call.failed ? tail(call.stderr || call.stdout) : payload?.isError ? `tool error: ${text.slice(0, 160)}` : read.expect && bytes > 2 ? `result lacks ${JSON.stringify(read.expect)}` : 'empty result' };
  }

  const again = listTools(options, home, entry.id);
  const same = again.names && first.names && again.names.join('\n') === first.names.join('\n');
  steps.restart = same
    ? { result: 'pass', ms: again.run.ms, tools: again.names.length }
    : { result: 'fail', ms: again.run.ms, detail: again.names ? 'a new process listed different tools' : tail(again.run.stderr || again.run.stdout) || 'no tools after restart' };

  if (entry.auth === 'oauth') {
    const logout = cli(options, home, ['mcp', 'logout', entry.id]);
    const after = listTools(options, home, entry.id);
    const lost = !logout.failed && !(after.names?.length);
    steps.revoke = lost
      ? { result: 'pass', ms: logout.ms, detail: 'tools are no longer reachable after sign-out' }
      : { result: 'fail', ms: logout.ms, detail: logout.failed ? tail(logout.stderr || logout.stdout) : `${after.names.length} tools still listed after sign-out` };
  } else {
    steps.revoke = { result: 'not-applicable', detail: entry.auth === 'none' ? 'no sign-in to revoke' : 'the credential lives in the operator environment' };
  }
  cleanup();

  const results = STEPS.map(step => steps[step].result);
  if (results.every(result => result === 'pass' || result === 'not-applicable')) receipt.verdict = 'qualified';
  else if (!results.includes('fail') && steps.read.result === 'not-run') receipt.verdict = 'needs-read';
  return receipt;
}

export function readReceipts(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort()
    .map(name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')))
    .filter(receipt => receipt.schema === RECEIPT_SCHEMA);
}

export function statusFor(entry, receipt) {
  if (!receipt || receipt.kind !== 'live' || receipt.url !== entry.url) return entry.auth === 'none' ? 'documented' : 'needs-sign-in';
  return STATUSES.includes(receipt.verdict) ? receipt.verdict : 'failed';
}

export function summarize(catalog, receipts) {
  const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
  const counts = Object.fromEntries(STATUSES.map(status => [status, 0]));
  for (const entry of catalog.connections) counts[statusFor(entry, byId.get(entry.id))] += 1;
  return { entries: catalog.connections.length, ...counts,
    needs_sign_in: counts['needs-sign-in'], needs_read: counts['needs-read'] };
}

function table(catalog, receipts) {
  const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
  const mark = { pass: 'pass', fail: 'FAIL', 'not-applicable': 'n/a', 'not-run': '-' };
  const lines = [`${'id'.padEnd(18)} ${'status'.padEnd(14)} ${STEPS.map(step => step.padEnd(10)).join(' ')} detail`];
  for (const entry of catalog.connections) {
    const receipt = byId.get(entry.id);
    const failed = receipt && STEPS.map(step => receipt.steps[step]).find(step => step?.result === 'fail');
    lines.push(`${entry.id.padEnd(18)} ${statusFor(entry, receipt).padEnd(14)} ${STEPS.map(step => (mark[receipt?.steps[step]?.result] ?? '-').padEnd(10)).join(' ')} ${failed?.detail ?? ''}`.trimEnd());
  }
  return lines.join('\n');
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const catalog = loadCatalog(options.catalog);
  if (command === 'preflight') {
    const results = [];
    const entries = selected(catalog, options.only);
    for (let i = 0; i < entries.length; i += 8) results.push(...await Promise.all(entries.slice(i, i + 8).map(preflightEntry)));
    fs.mkdirSync(options.out, { recursive: true });
    fs.writeFileSync(path.join(options.out, 'preflight.json'), `${JSON.stringify({ checked_at: new Date().toISOString(), results }, null, 2)}\n`);
    for (const item of results) console.log(`${item.id.padEnd(18)} http=${String(item.http_status).padEnd(4)} sign-in=${item.sign_in}`);
    return 0;
  }
  if (command === 'run') {
    const home = options.home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'codewhale-qualify-'));
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(options.out, { recursive: true });
    try {
      const client = clientIdentity(options, home);
      cli(options, home, ['config', 'set', 'telemetry', 'false']);
      for (const entry of selected(catalog, options.only)) {
        const receipt = qualifyEntry(entry, options, home, client);
        if (receipt.verdict !== 'needs-sign-in') fs.writeFileSync(path.join(options.out, `${entry.id}.json`), `${JSON.stringify(receipt, null, 2)}\n`);
        console.error(`${entry.id.padEnd(18)} ${receipt.verdict}`);
      }
    } finally {
      if (!options.home) {
        try {
          if (process.platform !== 'win32') spawnSync('chmod', ['-R', 'u+w', home]);
          fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
        } catch (error) {
          console.error(`warning: could not remove the temporary profile ${home}: ${error.code ?? error.message}`);
        }
      }
    }
  }
  if (!['run', 'report', 'apply'].includes(command)) throw new Error(`unknown command ${command}`);
  const receipts = readReceipts(options.out);
  if (command === 'apply') {
    const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
    for (const entry of catalog.connections) entry.status = statusFor(entry, byId.get(entry.id));
    catalog.qualified_at = receipts.map(receipt => receipt.ran_at).sort().at(-1)?.slice(0, 10) ?? catalog.qualified_at;
    fs.writeFileSync(options.catalog, `${JSON.stringify(catalog, null, 2)}\n`);
  }
  const summary = summarize(catalog, receipts);
  console.log(table(catalog, receipts));
  console.log(`\n${JSON.stringify(summary)}`);
  if (options.suiteOut) {
    const live = receipts.filter(receipt => receipt.kind === 'live');
    fs.mkdirSync(path.dirname(options.suiteOut), { recursive: true });
    fs.writeFileSync(options.suiteOut, `${JSON.stringify({ suite: 'connector-qualification', kind: 'live',
      ran_at: live.map(receipt => receipt.ran_at).sort().at(-1) ?? null,
      revision: { codewhale: live[0]?.client.commit ?? null, version: live[0]?.client.version ?? null },
      passed: summary.qualified === summary.entries, metrics: summary }, null, 2)}\n`);
  }
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; }, error => { console.error(`error: ${error.message}`); process.exitCode = 2; });
}
