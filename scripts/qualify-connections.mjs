#!/usr/bin/env node
// Qualify catalog connections through the real Codewhale client.
//
//   check       the unattended check: public metadata for every entry and, for
//               servers that need no account, one read through the client
//   preflight   print everything one server says about itself; writes nothing
//   run         connect, list tools, one read, restart, revoke, in an isolated profile
//   report      summarize what is on disk
//   apply       write each entry's status into the catalog from its evidence
//
// Evidence lives in connections/qualification: a full receipt for each entry
// that qualified, and one row per entry in checks.json for the rest. `kind` is
// `live` for a vendor's real endpoint and `fixture` for a local test server; a
// fixture pass never qualifies a vendor entry.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenEnv } from './connection-token.mjs';
import { inTurn, openReads, preflightEntry, sendsAway, USABLE_ROUTES, validIssuer } from './connection-preflight.mjs';

export const RECEIPT_SCHEMA = 'codewhale.connection-qualification/1';
export const CHECKS_SCHEMA = 'codewhale.connection-checks/1';
export const STEPS = ['connect', 'list_tools', 'read', 'restart', 'revoke'];
export const STATUSES = ['qualified', 'failed', 'needs-sign-in', 'needs-read', 'documented'];
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FAILING_RUNS = 2;
const GUESSES = 3;
const WANTS_ACCOUNT = /unauthori[sz]ed|forbidden|authenticat|authori[sz]ation|\b40[13]\b/i;

function parseArgs(argv) {
  const options = { only: null, codewhale: 'codewhale', catalog: path.join(ROOT, 'connections/catalog.json'),
    out: path.join(ROOT, 'connections/qualification'), home: null, signIn: false, kind: 'live', suiteOut: null, timeout: 120,
    jobs: 8, clients: 3, metadataOnly: false, resume: false, carry: null };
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
    else if (arg === '--jobs') options.jobs = Number(value());
    else if (arg === '--clients') options.clients = Number(value());
    else if (arg === '--carry') options.carry = path.resolve(value());
    else if (arg === '--sign-in') options.signIn = true;
    else if (arg === '--metadata-only') options.metadataOnly = true;
    else if (arg === '--resume') options.resume = true;
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else rest.push(arg);
  }
  if (!['live', 'fixture'].includes(options.kind)) throw new Error('--kind must be live or fixture');
  for (const name of ['jobs', 'clients', 'timeout']) if (!(options[name] >= 1)) throw new Error(`--${name} must be 1 or more`);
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

// A server or the client may repeat a key back. Whatever they say is kept in a
// receipt or printed, so the key is taken out before anything else sees it.
const withoutSecret = (text, secret) => (secret ? text.replaceAll(secret, '[key]') : text);

function cli(options, home, args, { inherit = false, timeout } = {}) {
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(options.codewhale, [...(options.codewhalePrefix ?? []), ...args], {
      env: { ...process.env, CODEWHALE_HOME: home, NO_COLOR: '1' },
      stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let error;
    const timer = setTimeout(() => { error = `no result in ${timeout ?? options.timeout} seconds`; child.kill('SIGKILL'); }, (timeout ?? options.timeout) * 1000);
    child.stdout?.setEncoding('utf8').on('data', text => { stdout += text; });
    child.stderr?.setEncoding('utf8').on('data', text => { stderr += text; });
    child.on('error', failure => { error = failure.message; });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout: withoutSecret(stdout, options.secret), stderr: withoutSecret(stderr, options.secret), ms: Date.now() - started, failed: code !== 0 || Boolean(error), error });
    });
  });
}

const tail = (text, length = 240) => text.trim().split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, length);

function parseJson(text) {
  const start = text.search(/[\[{]/);
  if (start < 0) return null;
  try { return JSON.parse(text.slice(start)); } catch { return null; }
}

async function clientIdentity(options, home) {
  const version = await cli(options, home, ['--version']);
  const match = version.stdout.match(/codewhale\s+(\S+)(?:\s+\(([0-9a-f]+)\))?/);
  if (version.failed || !match) throw new Error(`cannot run ${options.codewhale} --version: ${version.error ?? tail(version.stderr)}`);
  return { name: 'codewhale', version: match[1], commit: match[2] ?? null, os: `${os.platform()}-${os.arch()}` };
}

async function listTools(options, home, id) {
  const run = await cli(options, home, ['mcp', 'tools', id, '--json']);
  const tools = parseJson(run.stdout);
  return { run, names: Array.isArray(tools) ? tools.map(tool => tool.name).sort() : null };
}

async function tryRead(options, home, id, read) {
  const call = await cli(options, home, ['mcp', 'call', id, read.tool, JSON.stringify(read.arguments ?? {}), '--json']);
  const payload = parseJson(call.stdout);
  const text = (payload?.content ?? []).map(part => part.text ?? '').join('\n');
  const bytes = Buffer.byteLength(text || JSON.stringify(payload?.structuredContent ?? ''));
  const ok = !call.failed && payload && !payload.isError && bytes > 2 && (!read.expect || text.toLowerCase().includes(read.expect.toLowerCase()));
  return ok
    ? { result: 'pass', ms: call.ms, tool: read.tool, bytes }
    : { result: 'fail', ms: call.ms, tool: read.tool,
        detail: call.failed ? call.error ?? tail(call.stderr || call.stdout) : payload?.isError ? `tool error: ${text.slice(0, 160)}` : read.expect && bytes > 2 ? `result lacks ${JSON.stringify(read.expect)}` : 'empty result' };
}

// `guesses` are reads the server itself marks read-only and that need no
// arguments. They are tried only when the entry names no read, and a guess
// that fails says nothing about the server: the entry still needs a read.
export async function qualifyEntry(entry, options, home, client, guesses = []) {
  const steps = {};
  const receipt = { schema: RECEIPT_SCHEMA, id: entry.id, url: entry.url, kind: options.kind, ran_at: new Date().toISOString(),
    client, sign_in: entry.auth, steps, verdict: 'failed' };
  const skipRest = (from, detail) => {
    for (const step of STEPS.slice(STEPS.indexOf(from))) steps[step] ??= { result: 'not-run', detail };
  };
  const keyIn = tokenEnv(entry);
  if (entry.auth === 'bearer') options = { ...options, secret: process.env[keyIn] };
  const cleanup = () => cli(options, home, ['mcp', 'remove', entry.id]);

  if (entry.auth === 'oauth' && !options.signIn) {
    skipRest('connect', 'needs an interactive sign-in; rerun with --sign-in');
    receipt.verdict = 'needs-sign-in';
    return receipt;
  }
  if (entry.auth === 'bearer' && entry.token?.headers) {
    skipRest('connect', 'its key goes in a header of its own, which this runner does not set up; try it from the app');
    receipt.verdict = 'needs-sign-in';
    return receipt;
  }
  if (entry.auth === 'bearer' && !options.secret) {
    skipRest('connect', `set ${keyIn} in this shell to qualify; the value is never written down`);
    receipt.verdict = 'needs-sign-in';
    return receipt;
  }
  if (entry.auth === 'bearer' && options.kind === 'live') {
    const elsewhere = await sendsAway(entry.url);
    if (elsewhere) {
      steps.connect = { result: 'fail', ms: 0, detail: `${elsewhere}; the key was not sent` };
      skipRest('list_tools', 'connect failed');
      return receipt;
    }
  }

  const add = await cli(options, home, ['mcp', 'add', entry.id, '--url', entry.url,
    ...(entry.auth === 'bearer' ? ['--bearer-token-env-var', keyIn] : [])]);
  if (add.failed) {
    steps.connect = { result: 'fail', ms: add.ms, detail: `add: ${add.error ?? tail(add.stderr || add.stdout)}` };
    skipRest('list_tools', 'connect failed');
    return receipt;
  }
  if (entry.auth === 'oauth') {
    console.error(`\n== ${entry.name}: sign in when the browser opens. Use an account you are happy to test with. ==`);
    const login = await cli(options, home, ['mcp', 'login', entry.id], { inherit: true, timeout: 600 });
    if (login.failed) {
      steps.connect = { result: 'fail', ms: login.ms, detail: `login exited ${login.code ?? login.error}` };
      skipRest('list_tools', 'sign-in failed');
      await cleanup();
      return receipt;
    }
  }
  const connect = await cli(options, home, ['mcp', 'connect', entry.id]);
  const connected = !connect.failed && /connected/i.test(connect.stdout + connect.stderr);
  steps.connect = { result: connected ? 'pass' : 'fail', ms: connect.ms, detail: connect.error ?? tail(connect.stdout || connect.stderr) };
  if (!connected) {
    skipRest('list_tools', 'connect failed');
    await cleanup();
    return receipt;
  }

  const first = await listTools(options, home, entry.id);
  steps.list_tools = first.names?.length
    ? { result: 'pass', ms: first.run.ms, tools: first.names.length }
    : { result: 'fail', ms: first.run.ms, detail: tail(first.run.stderr || first.run.stdout) || 'no tools listed' };

  const read = entry.qualify?.read;
  if (read && first.names && !first.names.includes(read.tool)) {
    steps.read = { result: 'fail', tool: read.tool, detail: 'the server does not list this tool' };
  } else if (read) {
    steps.read = await tryRead(options, home, entry.id, read);
  } else {
    const tried = [];
    for (const tool of guesses.filter(name => first.names?.includes(name)).slice(0, GUESSES)) {
      const attempt = await tryRead(options, home, entry.id, { tool });
      if (attempt.result === 'pass') { steps.read = attempt; break; }
      tried.push(`${tool}: ${attempt.detail}`);
    }
    steps.read ??= { result: 'not-run', detail: tried.length ? `no read worked; ${tried.join('; ')}`.slice(0, 400) : 'the entry names no read, and the server marks none that needs no arguments' };
  }

  const again = await listTools(options, home, entry.id);
  const same = again.names && first.names && again.names.join('\n') === first.names.join('\n');
  steps.restart = same
    ? { result: 'pass', ms: again.run.ms, tools: again.names.length }
    : { result: 'fail', ms: again.run.ms, detail: again.names ? 'a new process listed different tools' : tail(again.run.stderr || again.run.stdout) || 'no tools after restart' };

  if (entry.auth === 'oauth') {
    const logout = await cli(options, home, ['mcp', 'logout', entry.id]);
    const after = await listTools(options, home, entry.id);
    const lost = !logout.failed && !(after.names?.length);
    steps.revoke = lost
      ? { result: 'pass', ms: logout.ms, detail: 'tools are no longer reachable after sign-out' }
      : { result: 'fail', ms: logout.ms, detail: logout.failed ? tail(logout.stderr || logout.stdout) : `${after.names.length} tools still listed after sign-out` };
  } else {
    steps.revoke = { result: 'not-applicable', detail: entry.auth === 'none' ? 'no sign-in to revoke' : 'the credential lives in the operator environment' };
  }
  await cleanup();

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

export function readChecks(directory) {
  const file = path.join(directory, 'checks.json');
  if (!fs.existsSync(file)) return { schema: CHECKS_SCHEMA, checked_at: null, listed: [], left_out: [] };
  const checks = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (checks.schema !== CHECKS_SCHEMA) throw new Error(`${file}: not ${CHECKS_SCHEMA}`);
  return checks;
}

// One row per line, so a change to one server is a change to one line.
export function writeChecks(directory, checks) {
  for (const row of [...checks.listed, ...checks.left_out]) {
    if (row.issuer !== undefined && !validIssuer(row.issuer)) throw new Error('Refusing to record an invalid issuer');
  }
  const rows = list => (list.length ? `[\n${[...list].sort((a, b) => (a.id < b.id ? -1 : 1)).map(row => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]` : '[]');
  const file = path.join(directory, 'checks.json');
  fs.writeFileSync(`${file}.tmp`, `{\n  "schema": ${JSON.stringify(CHECKS_SCHEMA)},\n  "checked_at": ${JSON.stringify(checks.checked_at)},\n  "listed": ${rows(checks.listed)},\n  "left_out": ${rows(checks.left_out)}\n}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

const failedStep = receipt => {
  const step = STEPS.find(name => receipt.steps[name]?.result === 'fail');
  return step && `${step}: ${receipt.steps[step].detail}`;
};

// What this run found, in the few words the table keeps.
export function finding(entry, seen, receipt) {
  const row = { id: entry.id, url: entry.url, answer: seen.answer, ...(seen.route ? { route: seen.route } : {}), ...(seen.issuer ? { issuer: seen.issuer } : {}),
    ...(seen.takes_secret ? { takes_secret: seen.takes_secret } : {}), ...((entry.token || entry.auth === 'bearer') && seen.refuses ? { refuses: seen.refuses } : {}) };
  if (receipt && receipt.verdict !== 'qualified') row.run = receipt.verdict;
  const detail = seen.detail ?? (receipt?.verdict === 'failed' ? failedStep(receipt) : receipt?.verdict === 'needs-read' && receipt.steps.read.detail.startsWith('no read worked') ? receipt.steps.read.detail : null);
  return detail ? { ...row, detail: detail.replace(/\s+/g, ' ').slice(0, 200) } : row;
}

// Why a listed entry does not work today, or null if it does.
export function problem(entry, row) {
  if (row.answer === 'none') return row.detail;
  if (row.takes_secret) return `its ${row.takes_secret} tool takes a password or key`;
  if (row.run === 'failed') return row.detail ?? 'the client run failed';
  if (entry.auth === 'none' && row.answer !== 'open') return 'now asks for a sign-in';
  if (entry.auth === 'bearer' && !row.refuses) return row.detail ?? 'no longer turns away a caller without a key';
  if (entry.auth === 'oauth' && !USABLE_ROUTES.has(row.route)) return row.detail ?? 'no longer offers a sign-in a new client can use';
  return null;
}

// A server gets a second chance before it counts as failed: the days of
// failing checks are kept, and one good check clears them. A server that turns
// automated reads away tells us nothing, so its last real finding stands. What
// the client found stands until the client runs again (`client` is its verdict
// in this check, or null), and a person's failed `run` until it gets through.
export function record(previous, row, { trouble = null, client = null, today }) {
  const known = previous?.url === row.url ? previous : null;
  if (row.answer === 'refused' && known) return { ...known, unread_since: known.unread_since ?? today };
  const now = { ...row, ...(client === null && row.answer === known?.answer && known.run ? { run: known.run } : {}) };
  const same = known && ['answer', 'route', 'issuer', 'run'].every(key => known[key] === now[key]);
  const failing = known?.failing ?? [];
  return { ...now, since: same ? known.since : today,
    ...(known?.run_failed && client !== 'qualified' ? { run_failed: known.run_failed } : {}),
    ...(trouble ? { failing: failing.length >= FAILING_RUNS || failing.includes(today) ? failing : [...failing, today] } : {}) };
}

export function statusFor(entry, receipt, row) {
  const current = row?.url === entry.url ? row : null;
  if (current?.run_failed || (current?.failing ?? []).length >= FAILING_RUNS) return 'failed';
  if (receipt?.kind === 'live' && receipt.url === entry.url && receipt.verdict === 'qualified') return 'qualified';
  if (entry.auth !== 'none') return 'needs-sign-in';
  return current?.run === 'needs-read' ? 'needs-read' : 'documented';
}

// A candidate has no `auth` until the check shows how a person would connect:
// by signing in, if a new client can, or without an account. One harmless read
// does not show that a server is useful without an account, so the second needs
// `open`, set by someone who looked. Returns how to list it, or why not.
export function settle(candidate, receipt, row) {
  if (row.answer === 'none') return { reason: 'no answer' };
  if (row.answer === 'refused') return { reason: 'turns automated reads away' };
  if (row.takes_secret) return { reason: 'asks for a password or key through a tool' };
  if (candidate.open && row.answer === 'open') {
    if (receipt?.verdict === 'qualified' && receipt.url === candidate.url) return { auth: 'none', status: 'qualified', read: candidate.qualify?.read ?? { tool: receipt.steps.read.tool } };
    if (row.run === 'needs-read') return { auth: 'none', status: 'needs-read' };
  }
  // Our client got in and then could not work with it; signing in will not help.
  if (row.run === 'failed' && !WANTS_ACCOUNT.test(row.detail ?? '')) return { reason: 'the client run failed' };
  if (USABLE_ROUTES.has(row.route) && !candidate.key_only) return { auth: 'oauth', status: 'needs-sign-in' };
  // A key cannot be checked without one; that the server asks for one can.
  if (candidate.token) return row.refuses ? { auth: 'bearer', status: 'needs-sign-in' } : { reason: 'answers without the key its documentation asks for' };
  if (row.route === 'registered-apps') return { reason: 'only apps the vendor registered' };
  if (row.route === 'unusable') return { reason: 'a sign-in our clients refuse' };
  if (row.answer === 'sign-in' || row.run === 'failed') return { reason: 'asks for a key, offers no sign-in' };
  if (candidate.open) return { reason: 'the client has not run it yet' };
  return { reason: 'answers without an account, but nobody has confirmed that is enough' };
}

export function summarize(catalog, receipts, checks = { listed: [] }) {
  const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
  const rows = new Map(checks.listed.map(row => [row.id, row]));
  const counts = Object.fromEntries(STATUSES.map(status => [status, 0]));
  for (const entry of catalog.connections) counts[statusFor(entry, byId.get(entry.id), rows.get(entry.id))] += 1;
  return { entries: catalog.connections.length, ...counts,
    needs_sign_in: counts['needs-sign-in'], needs_read: counts['needs-read'] };
}

function table(catalog, receipts, checks) {
  const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
  const rows = new Map(checks.listed.map(row => [row.id, row]));
  const lines = [`${'id'.padEnd(28)} ${'status'.padEnd(14)} ${'answer'.padEnd(8)} ${'route'.padEnd(13)} ${'checked'.padEnd(10)} detail`];
  for (const entry of catalog.connections) {
    const receipt = byId.get(entry.id);
    const row = rows.get(entry.id);
    const detail = [row?.run_failed, row?.detail, row?.failing && `failing ${row.failing.join(', ')}`, row?.unread_since && `not readable since ${row.unread_since}`].filter(Boolean).join('; ');
    lines.push(`${entry.id.padEnd(28)} ${statusFor(entry, receipt, row).padEnd(14)} ${(row?.answer ?? '-').padEnd(8)} ${(row?.route ?? '-').padEnd(13)} ${(receipt?.ran_at ?? checks.checked_at ?? '-').slice(0, 10).padEnd(10)} ${detail}`.trimEnd());
  }
  return lines.join('\n');
}

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { while (queue.length) await work(queue.shift()); }));
}

// Throwaway client profiles, one per client that may run at once.
async function withProfiles(options, count, work) {
  const base = options.home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'codewhale-qualify-'));
  const free = Array.from({ length: count }, (_, index) => path.join(base, `profile-${index + 1}`));
  const waiting = [];
  try {
    for (const home of free) fs.mkdirSync(home, { recursive: true });
    const client = await clientIdentity(options, free[0]);
    for (const home of free) await cli(options, home, ['config', 'set', 'telemetry', 'false']);
    const borrow = async use => {
      const home = free.pop() ?? await new Promise(resolve => waiting.push(resolve));
      try { return await use(home); } finally { const next = waiting.shift(); if (next) next(home); else free.push(home); }
    };
    return await work(client, borrow);
  } finally {
    if (!options.home) {
      try {
        if (process.platform !== 'win32') spawnSync('chmod', ['-R', 'u+w', base]);
        fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch (error) {
        console.error(`warning: could not remove the temporary profile ${base}: ${error.code ?? error.message}`);
      }
    }
  }
}

const saveReceipt = (options, receipt) => fs.writeFileSync(path.join(options.out, `${receipt.id}.json`), `${JSON.stringify(receipt, null, 2)}\n`);

export async function check(catalog, options, now = new Date()) {
  const today = now.toISOString();
  const checks = readChecks(options.out);
  const previous = new Map(checks.listed.map(row => [row.id, row]));
  const carried = options.carry && fs.existsSync(options.carry) ? JSON.parse(fs.readFileSync(options.carry, 'utf8')) : null;
  if (carried && carried.checked_at > (checks.checked_at ?? '')) {
    for (const row of carried.listed) if (row.failing && previous.get(row.id)?.url === row.url) previous.set(row.id, { ...previous.get(row.id), failing: row.failing });
  }
  const known = new Set(catalog.connections.map(entry => entry.id));
  const rows = new Map([...previous].filter(([id]) => known.has(id)));
  const entries = selected(catalog, options.only).filter(entry => !options.resume || rows.get(entry.id)?.url !== entry.url);
  const receipts = [];
  const troubles = [];
  let done = 0;
  const save = () => writeChecks(options.out, { ...checks, checked_at: options.only ? checks.checked_at : today, listed: [...rows.values()] });

  const one = async (entry, runClient) => {
    const seen = await preflightEntry(entry);
    const named = entry.qualify?.read?.tool;
    const marked = seen.tools?.find(tool => tool.name === named)?.annotations?.readOnlyHint === true;
    let receipt = null;
    if (runClient && seen.answer === 'open' && (entry.auth ?? 'none') === 'none' && (!named || marked || !seen.tools.some(tool => tool.name === named))) {
      receipt = await runClient({ ...entry, auth: 'none' }, openReads(seen.tools));
    }
    const row = finding(entry, seen, receipt);
    const trouble = entry.auth ? problem(entry, row) : null;
    rows.set(entry.id, record(previous.get(entry.id), row, { trouble, client: receipt?.verdict ?? null, today: today.slice(0, 10) }));
    if (trouble) troubles.push(entry.id);
    if (receipt?.verdict === 'qualified') { receipts.push(receipt); if (!entry.auth) saveReceipt(options, receipt); }
    done += 1;
    if (!entry.auth && done % 10 === 0) save();
    console.error(`${String(done).padStart(4)}/${entries.length} ${entry.id.padEnd(28)} ${row.answer}${row.route ? ` ${row.route}` : ''}${receipt ? ` ${receipt.verdict}` : ''}${row.detail ? ` (${row.detail})` : ''}`);
  };
  if (options.metadataOnly) await pool(entries, options.jobs, entry => one(entry, null));
  else await withProfiles(options, options.clients, (client, borrow) => pool(entries, options.jobs, entry => one(entry,
    (target, guesses) => borrow(home => inTurn(target.url, async () => {
      const receipt = await qualifyEntry(target, options, home, client, guesses);
      return receipt.verdict === 'failed' && !WANTS_ACCOUNT.test(failedStep(receipt)) ? qualifyEntry(target, options, home, client, guesses) : receipt;
    })))));

  // When this many listed servers fail at once, the fault is here, not there.
  if (entries.length >= 20 && troubles.length > entries.length / 4) {
    throw new Error(`${troubles.length} of ${entries.length} entries failed at once; nothing was recorded. Check this machine's network and run it again.`);
  }
  for (const receipt of receipts) saveReceipt(options, receipt);
  save();
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const catalog = loadCatalog(options.catalog);
  if (command === 'preflight') {
    await pool(selected(catalog, options.only), options.jobs, async entry => {
      const { tools, ...seen } = await preflightEntry(entry);
      console.log(options.only ? JSON.stringify({ ...seen, ...(tools ? { tools: tools.length, open_reads: openReads(tools) } : {}) }, null, 2)
        : `${entry.id.padEnd(28)} http=${String(seen.http_status).padEnd(4)} ${seen.answer} ${seen.route ?? ''} ${seen.detail ?? ''}`.trimEnd());
    });
    return 0;
  }
  if (!['check', 'run', 'report', 'apply'].includes(command)) throw new Error(`unknown command ${command}`);
  fs.mkdirSync(options.out, { recursive: true });
  if (command === 'check') await check(catalog, options);
  if (command === 'run') {
    const checks = readChecks(options.out);
    const rows = new Map(checks.listed.map(row => [row.id, row]));
    await withProfiles(options, 1, async (client, borrow) => {
      for (const entry of selected(catalog, options.only)) {
        const receipt = await borrow(home => qualifyEntry(entry, options, home, client));
        const { run_failed: _, failing: __, ...row } = rows.get(entry.id)?.url === entry.url ? rows.get(entry.id) : { id: entry.id, url: entry.url };
        if (receipt.verdict === 'qualified') { saveReceipt(options, receipt); rows.set(entry.id, row); }
        if (receipt.verdict === 'failed') rows.set(entry.id, { ...row, run_failed: `${receipt.ran_at.slice(0, 10)} ${failedStep(receipt)}`.replace(/\s+/g, ' ').slice(0, 200) });
        if (options.kind === 'live') writeChecks(options.out, { ...checks, listed: [...rows.values()] });
        console.error(`${entry.id.padEnd(28)} ${receipt.verdict}${receipt.verdict === 'failed' ? ` (${failedStep(receipt)})` : ''}`);
      }
    });
  }
  const receipts = readReceipts(options.out);
  const checks = readChecks(options.out);
  if (command === 'apply') {
    const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
    const rows = new Map(checks.listed.map(row => [row.id, row]));
    for (const entry of catalog.connections) {
      const row = rows.get(entry.id);
      const status = statusFor(entry, byId.get(entry.id), row);
      if (status !== entry.status) console.log(`${entry.id}: ${entry.status} -> ${status}${status === 'failed' ? ` (${row.run_failed ?? problem(entry, row) ?? row.detail})` : ''}`);
      entry.status = status;
      if (status === 'qualified') entry.qualify ??= { read: { tool: byId.get(entry.id).steps.read.tool } };
    }
    catalog.checked_at = checks.checked_at?.slice(0, 10) ?? catalog.checked_at;
    catalog.qualified_at = receipts.map(receipt => receipt.ran_at).sort().at(-1)?.slice(0, 10) ?? catalog.qualified_at;
    fs.writeFileSync(options.catalog, `${JSON.stringify(catalog, null, 2)}\n`);
  }
  const summary = summarize(catalog, receipts, checks);
  if (command === 'report') console.log(table(catalog, receipts, checks));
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
