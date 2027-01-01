#!/usr/bin/env node
// Turn official MCP Registry entries, and servers a vendor documents itself,
// into entries of connections/catalog.json.
//
//   fetch    save the registry's latest entries, one JSON object per line
//   review   say what the rules make of names nobody has decided on yet
//   select   write a candidate for each name connections/registry-review.json lists
//   vendors  write a candidate for each server connections/vendor-review.json lists
//   add      put the candidates that passed the check into the catalog
//
// Between select or vendors and add the runner checks the candidates:
//   npm run qualify -- check --catalog connections/candidates/catalog.json --out connections/candidates
//
// The rules decide what may be listed. The review file holds what a rule cannot
// decide: which services matter, their category, and what to leave out and why.
//
// Many vendors publish their server only in their own documentation. Those are
// accepted when a page on the vendor's own domain names the exact address, and
// connections/vendor-review.json keeps that page and the day it was read.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { publicHttps, registrable, request } from './connection-preflight.mjs';
import { tokenProblem } from './connection-token.mjs';
import { loadCatalog, readChecks, readReceipts, settle, writeChecks } from './qualify-connections.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REGISTRY = 'https://registry.modelcontextprotocol.io';
const OFFICIAL = 'io.modelcontextprotocol.registry/official';
const PAGE_BYTES = 16 * 1024 * 1024; // a vendor's whole changelog can be one page
export const CATEGORIES = new Set(['dev', 'cloud', 'data', 'productivity', 'payments', 'docs', 'communication', 'design', 'sales', 'finance',
  'commerce', 'research', 'media', 'security', 'people', 'health', 'education', 'travel', 'other']);

// Anyone can get an address here, so it says nothing about who runs the server.
const SHARED = ['workers.dev', 'pages.dev', 'vercel.app', 'netlify.app', 'herokuapp.com', 'onrender.com', 'railway.app', 'fly.dev', 'run.app',
  'web.app', 'firebaseapp.com', 'appspot.com', 'cloudfunctions.net', 'azurewebsites.net', 'azurecontainerapps.io', 'azure-api.net', 'windows.net',
  'amazonaws.com', 'on.aws', 'awsapprunner.com', 'cloudfront.net', 'amplifyapp.com', 'supabase.co', 'deno.dev', 'deno.net', 'replit.app', 'replit.dev',
  'repl.co', 'ngrok.app', 'ngrok.io', 'ngrok.dev', 'ngrok-free.app', 'ngrok-free.dev', 'trycloudflare.com', 'hf.space', 'modal.run', 'github.io',
  'gitlab.io', 'gitbook.io', 'mintlify.app', 'mintlify.site', 'ondigitalocean.app', 'koyeb.app', 'zeabur.app', 'northflank.app', 'code.run',
  'sevalla.app', 'kinsta.app', 'convex.site', 'edgeone.app', 'surge.sh', 'glitch.me', 'webflow.io', 'framer.app', 'lovable.app', 'bolt.host',
  'base44.app', 'manus.space', 'chatgpt.site', 'val.run', 'sprites.app', 'exe.xyz', 'duckdns.org', 'nip.io', 'sslip.io', 'myshopify.com', 'wpcomstaging.com'];
const MCP_HOSTS = ['smithery.ai', 'run.tools', 'glama.ai', 'mcp.run', 'fastmcp.app', 'fastmcp.cloud', 'alpic.live', 'apify.actor', 'blaxel.ai', 'mcpize.run',
  'pipeworx.io', 'composio.dev', 'pipedream.net', 'arcade.dev', 'klavis.ai', 'metorial.com', 'getgram.ai', 'stlmcp.com', 'gumloop.com', 'mcp.ai',
  'universalmcp.app', 'usefulapi.io', 'mcp-dir.com', 'mcphosting.io', 'zohomcp.com', 'apick.app', 'cotlet.dev', 'rube.app', 'mctx.ai', 'mcpcentral.io'];
const TRIAL = /^(test|tests|testing|demo|demos|example|examples|sample|staging|stage|sandbox|preview|playground|localhost|hello-world|helloworld|template|dev)$/;
const REGION = /^(eu|us|uk|au|ca|in|de|fr|jp|sg|ap|apac|emea|latam|mena|(us|eu|ap|ca|sa|me|af)-(east|west|central|north|south|southeast|northeast)-?\d*)$/;

const under = (host, suffixes) => suffixes.some(suffix => host === suffix || host.endsWith(`.${suffix}`));

export const ownDomain = name => name.split('/')[0].split('.').reverse().join('.').toLowerCase();

const fixedHttps = value => publicHttps(value) && !/[{}]|%7B|%7D/i.test(value);

// A vendor's own server at one fixed address, or the reason it is not one.
// `elsewhere`: it runs on another domain, so one of the vendor's own pages has
// to name that host before it is accepted. `wanted` picks one of the
// entry's own addresses when the first is not the service people know.
export function judge({ server, _meta }, wanted) {
  const official = _meta?.[OFFICIAL] ?? {};
  if (official.status !== 'active' || official.isLatest === false) return { drop: 'its latest version is not active' };
  if (/^io\.github\./i.test(server.name)) return { drop: 'published under a GitHub name, not a domain' };
  const domain = registrable(ownDomain(server.name));
  if (under(ownDomain(server.name), [...SHARED, ...MCP_HOSTS])) return { drop: 'shared hosting' };
  if (server.name.split('/')[1]?.split(/[-_.]/).some(word => TRIAL.test(word) && word !== 'dev')) return { drop: 'looks like a test or a demo' };
  const remotes = (server.remotes ?? []).filter(remote => remote.type === 'streamable-http' && (!wanted || remote.url === wanted));
  if (!remotes.length) return { drop: 'no streamable HTTP address' };
  const fixed = remotes.filter(remote => fixedHttps(remote.url));
  if (!fixed.length) return { drop: 'no fixed https address' };
  const free = fixed.filter(remote => !(remote.headers ?? []).some(header => header.isRequired));
  if (!free.length) return { drop: 'needs a header' };
  const choices = free.map(remote => {
    const url = new URL(remote.url);
    const labels = url.hostname.toLowerCase().slice(0, -registrable(url.hostname).length).split('.').filter(Boolean);
    return { remote, own: registrable(url.hostname) === domain, shared: under(url.hostname.toLowerCase(), [...SHARED, ...MCP_HOSTS]),
      trial: [...labels, ...url.pathname.toLowerCase().split('/')].some(word => TRIAL.test(word)), regional: labels.some(label => REGION.test(label)) };
  });
  const hosted = choices.filter(choice => !choice.shared);
  if (!hosted.length) return { drop: 'shared hosting' };
  const real = hosted.filter(choice => !choice.trial);
  if (!real.length) return { drop: 'looks like a test or a demo' };
  real.sort((a, b) => (Number(b.own) - Number(a.own)) || (Number(a.regional) - Number(b.regional)));
  const { remote, own } = real[0];
  return { url: remote.url, domain, ...(own ? {} : { elsewhere: true }) };
}

const plain = text => String(text ?? '').normalize('NFC').replace(/[\p{Extended_Pictographic}\u200D\uFE0F®™©]/gu, '').replace(/[\s\u0000-\u001F\u007F]+/g, ' ').trim();
const clip = (text, limit) => (text.length <= limit ? text : `${text.slice(0, limit - 3).replace(/\s+\S*$/, '')}...`);

// "Acme MCP Server (Official): the best CRM" is Acme.
export function cleanName(title) {
  let name = plain(title).replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ').trim().split(/\s+[|–—·•-]\s+|\s*[–—]\s*|:\s+/)[0];
  name = name.replace(/^(the\s+)?official\s+/i, '');
  for (let before = null; before !== name;) {
    before = name;
    name = name.replace(/\s+(official|remote|hosted|mcp|server|connector)$/i, '');
  }
  return clip(name.trim(), 80);
}

// Sentences that only say how to get in or where to read more.
const ACCESS = /^(?:(?:free|read-only)[;,.]?\s+)*(?:oauth|openid|sign[- ]?in|log[- ]?in|authenticate\b|hosted(?:,|\.| server\b)|requires? |no (?:api |separate )?(?:keys?|account|login|sign-?up|install)|google (?:oauth|sign[- ]?in)|free [\w.]+ account|use (?:oauth|openid|an? api)|bring your own|public tools need|learn more|read more)/i;
const squash = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// "... from any MCP client", "... via OAuth": true of every entry.
const PLUMBING = /\s*[—–,-]?\s*\b(?:via|over|through|with|from|using|in)\s+(?:an?\s+|any\s+|one\s+)?(?:authenticated\s+|hosted\s+)*(?:MCP|OAuth)\b(?:[- ](?:compatible|enabled))?(?:\s+AI)?(?:\s+(?:clients?|servers?|assistants?|agents?|hosts?))?(?=\s*[.,:;—–]|$)/gi;
const KIND = String.raw`(?:(?:an?|the|official|remote|hosted)\s+)*`;

// The vendor's own description, less what the catalog says by itself: that it
// is an MCP server, whose it is and how to sign in. Empty when nothing is left.
export function cleanSummary(text, name = '') {
  let summary = plain(text);
  const lead = summary.match(/^(.{0,60}?)\s*\bMCP(?:\s+server)?(?:\s*(?:[.:–—]|\s[-–—])|\s+for\s+[^.,:]{1,30}(?::|\s[-–—]))\s+(?=\S)/i)
    ?? summary.match(/^((?=.{0,30}\bofficial\b).{0,60}?)\s*\bserver(?:\s+for\s+[^.:–—]{1,30})?\s*(?:[.:–—]|\s[-–—])\s+(?=\S)/i);
  if (lead) {
    const said = squash(lead[1].replace(/['’]s\b/g, '').replace(/\b(?:the|an?|official|remote|hosted|for)\b/gi, ''));
    if (said.length < 2 || squash(name).includes(said) || (name && said.includes(squash(name)) && said.length < squash(name).length + 6)) summary = summary.slice(lead[0].length);
  }
  const brand = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  summary = summary.replace(new RegExp(String.raw`^${KIND}(?:${brand}\s+)?${KIND}MCP(?:\s+server)?\s+(?:for|to|providing)\s+`, 'i'), '');
  const kept = summary.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).filter(sentence => !ACCESS.test(sentence) && !/https?:\/\//.test(sentence));
  summary = kept.join(' ').replace(PLUMBING, '').trim().replace(/^[a-z](?=[a-z\s])/, letter => letter.toUpperCase());
  return !summary || /[.!?]$/.test(summary) ? clip(summary, 280) : clip(`${summary.replace(/[\s,;:–—-]+$/, '')}.`, 280);
}

export function proposeId(name, taken = new Set()) {
  const domain = registrable(ownDomain(name));
  const [label, ...rest] = domain.split('.');
  const ending = rest.join('-');
  const options = [/^[a-z]/.test(label) ? label : `${ending}-${label}`, `${label}-${ending}`, `${ending}-${label}`]
    .map(id => id.replace(/[^a-z0-9-]/g, '-').slice(0, 64));
  return options.find(id => /^[a-z][a-z0-9-]{1,63}$/.test(id) && !taken.has(id)) ?? null;
}

const sameSite = (url, domain) => { try { return registrable(new URL(url).hostname) === domain; } catch { return false; } };
const alive = page => page.status !== null && (page.status < 400 || [401, 403, 405, 406, 429, 503].includes(page.status));

// One candidate from a registry entry and the decision made about it.
// `readPage(url)` returns { status, text } for one of the vendor's pages.
export async function candidate(registryEntry, decision, readPage) {
  const verdict = judge(registryEntry, decision.url);
  if (verdict.drop) return verdict;
  const { server } = registryEntry;
  if (!CATEGORIES.has(decision.category)) throw new Error(`${server.name}: category ${JSON.stringify(decision.category)}`);
  const host = new URL(verdict.url).hostname;
  const website = fixedHttps(server.websiteUrl) ? server.websiteUrl : null;
  if (verdict.elsewhere) {
    const pages = [decision.page, website].filter(url => url && sameSite(url, verdict.domain));
    let named = false;
    for (const url of pages) named ||= (await readPage(url)).text.includes(host);
    if (!named) return { drop: 'runs on a domain its own pages do not name' };
  }
  // A page about this server beats a home page, so when the registry gives only
  // the latter, look where vendors usually put the former. It has to name the server.
  let docs = null;
  const bare = !website || new URL(website).pathname === '/';
  if (!decision.docs && bare) {
    for (const url of [`https://${verdict.domain}/mcp`, `https://${verdict.domain}/docs/mcp`, `https://docs.${verdict.domain}/mcp`, `https://${verdict.domain}/integrations/mcp`, `https://docs.${verdict.domain}/integrations/mcp`]) {
      if (url === verdict.url) continue;
      const page = await readPage(url, { retry: false });
      if (page.status === 200 && page.text.includes(host)) { docs = url; break; }
    }
  }
  for (const url of [decision.docs, website, `https://${verdict.domain}/`, `https://www.${verdict.domain}/`]) {
    if (docs) break;
    const page = url && await readPage(url);
    if (page && alive(page) && (sameSite(url, verdict.domain) || /^https:\/\/github\.com\//.test(url) || page.text.includes(host))) docs = url;
  }
  if (!docs) return { drop: 'no working page from the vendor' };
  const name = decision.name ?? cleanName(server.title ?? '');
  const summary = decision.summary ?? cleanSummary(server.description, name);
  if (!name || !summary) return { drop: 'no name or description' };
  return { entry: { id: decision.id ?? proposeId(server.name), name, url: verdict.url, featured: false, category: decision.category, summary, docs, registry: server.name,
    ...(decision.read ? { qualify: { read: decision.read } } : {}), ...(decision.open ? { open: true } : {}) } };
}

const readable = text => text.replace(/\\u002[fF]|\\\/|&#x2[fF];|&#47;/g, '/').replace(/&(?:quot|apos|lt|gt|#34|#39|#x27);/g, ' ').replace(/\\u0026|&amp;/g, '&');

// Whether a page names this exact address. A longer address that starts the
// same way is another one. Code samples are often split into coloured spans.
export function namesAddress(text, address) {
  const bare = address.replace(/\/$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exact = new RegExp(`${bare}/?(?![\\w/%?&=-]|\\.\\w)`);
  const page = readable(text);
  return exact.test(page) || exact.test(page.replace(/<[^>]*>/g, ''));
}

// One candidate from a server the vendor documents. `seen` says why nothing but
// a person could read the page; without it the page has to name the address now.
// `key_only` says why a sign-in the server announces is not open to a new client.
export async function documented(id, decision, readPage) {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id)) throw new Error(`${id}: not an id`);
  if (!CATEGORIES.has(decision.category)) throw new Error(`${id}: category ${JSON.stringify(decision.category)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(decision.read_on ?? '')) throw new Error(`${id}: say when its documentation was read`);
  for (const why of ['seen', 'key_only']) if (decision[why] !== undefined && !(typeof decision[why] === 'string' && decision[why].length > 10)) throw new Error(`${id}: ${why} says why`);
  if (decision.key_only && !decision.token) throw new Error(`${id}: say how its key is sent`);
  if (!fixedHttps(decision.url)) return { drop: 'no fixed https address' };
  const { hostname } = new URL(decision.url);
  if (under(hostname, [...SHARED, ...MCP_HOSTS])) return { drop: 'shared hosting' };
  if (!fixedHttps(decision.docs) || under(new URL(decision.docs).hostname, [...SHARED, ...MCP_HOSTS])) return { drop: "its documentation is not on the vendor's own site" };
  if (decision.token) {
    const problem = tokenProblem(decision.token);
    if (problem) throw new Error(`${id}: ${problem}`);
    const own = [decision.docs, decision.url, ...(decision.also ?? [])].map(url => registrable(new URL(url).hostname));
    if (!own.includes(registrable(new URL(decision.token.url).hostname))) return { drop: "its key page is not on the vendor's own site" };
  }
  if (!decision.seen) {
    const page = await readPage(decision.docs);
    if (page.status !== 200) return { drop: 'its documentation could not be read' };
    if (page.url && registrable(new URL(page.url).hostname) !== registrable(new URL(decision.docs).hostname)) return { drop: 'its documentation moved to another site' };
    if (!namesAddress(page.text, decision.url)) return { drop: 'its documentation does not name this address' };
  }
  return { entry: { id, name: decision.name, url: decision.url, featured: false, category: decision.category, summary: decision.summary, docs: decision.docs,
    ...(decision.note ? { note: decision.note } : {}), ...(decision.token ? { token: decision.token } : {}), ...(decision.key_only ? { key_only: true } : {}), ...(decision.read ? { qualify: { read: decision.read } } : {}), ...(decision.open ? { open: true } : {}) } };
}

// The order fields have in the catalog.
export function listing(entry, { auth, status, read }) {
  return { id: entry.id, name: entry.name, url: entry.url, auth, ...(auth === 'bearer' ? { token: entry.token } : {}), status, featured: entry.featured ?? false, category: entry.category, summary: entry.summary,
    ...(entry.enabledTools ? { enabledTools: entry.enabledTools } : {}), docs: entry.docs, ...(entry.note ? { note: entry.note } : {}), ...(entry.registry ? { registry: entry.registry } : {}),
    ...(status === 'qualified' ? { qualify: { read } } : entry.qualify ? { qualify: entry.qualify } : {}) };
}

export function readReview(file) {
  const review = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const name of Object.keys(review.list)) if (review.skip[name]) throw new Error(`${name}: both listed and skipped`);
  return review;
}

export function readVendors(file) {
  const vendors = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { kept: [], list: {}, skip: {} };
  for (const id of Object.keys(vendors.list)) if (vendors.skip[id]) throw new Error(`${id}: both listed and skipped`);
  return vendors;
}

// Saved registry entries: a file with one JSON object per line, or a folder of
// saved API pages, plain or gzipped.
export function* readRegistry(source) {
  if (!fs.statSync(source).isDirectory()) {
    for (const line of fs.readFileSync(source, 'utf8').split('\n')) if (line.trim()) yield JSON.parse(line);
    return;
  }
  for (const name of fs.readdirSync(source).sort()) {
    if (!/\.json(\.gz)?$/.test(name)) continue;
    const bytes = fs.readFileSync(path.join(source, name));
    yield* JSON.parse(name.endsWith('.gz') ? zlib.gunzipSync(bytes) : bytes).servers;
  }
}

async function fetchRegistry(base, out) {
  let cursor = '';
  let count = 0;
  const file = fs.openSync(out, 'w');
  do {
    const page = await request('GET', `${base}/v0.1/servers?version=latest&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { headers: { Accept: 'application/json' } });
    if (page.status !== 200) throw new Error(`the registry answered ${page.status ?? page.error} after ${count} entries`);
    const { servers, metadata } = JSON.parse(page.text);
    for (const entry of servers) fs.writeSync(file, `${JSON.stringify(entry)}\n`);
    count += servers.length;
    cursor = metadata?.nextCursor ?? '';
  } while (cursor);
  fs.closeSync(file);
  return count;
}

function parseArgs(argv) {
  const options = { registry: null, names: null, review: path.join(ROOT, 'connections/registry-review.json'), vendors: path.join(ROOT, 'connections/vendor-review.json'), catalog: path.join(ROOT, 'connections/catalog.json'),
    evidence: path.join(ROOT, 'connections/qualification'), work: path.join(ROOT, 'connections/candidates'), jobs: 8 };
  const [command, ...rest] = argv;
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i].replace(/^--/, '');
    if (!(key in options) || rest[i + 1] === undefined) throw new Error(`unknown or empty option ${rest[i]}`);
    options[key] = key === 'jobs' ? Number(rest[i + 1]) : path.resolve(rest[i + 1]);
  }
  return { command, options };
}

const sameUrl = url => url.replace(/\/+$/, '');
const pageReader = () => {
  const pages = new Map();
  return (url, { retry } = {}) => {
    if (!pages.has(url)) pages.set(url, request('GET', url, { retry, headers: { Accept: 'text/html,application/xhtml+xml' }, limit: PAGE_BYTES }));
    return pages.get(url);
  };
};

const tally = reasons => Object.entries(reasons.reduce((counts, reason) => ({ ...counts, [reason]: (counts[reason] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);

async function select(options) {
  const review = readReview(options.review);
  const catalog = loadCatalog(options.catalog);
  // Entries without a registry name are kept by hand and win over an import.
  const byHand = new Map(catalog.connections.filter(entry => !entry.registry).flatMap(entry => [[entry.id, entry.id], [sameUrl(entry.url), entry.id]]));
  const found = new Map();
  for (const entry of readRegistry(options.registry)) if (review.list[entry.server.name]) found.set(entry.server.name, entry);
  fs.mkdirSync(options.work, { recursive: true });
  const readPage = pageReader();
  const entries = [];
  const dropped = [];
  const queue = Object.keys(review.list).sort();
  await Promise.all(Array.from({ length: options.jobs }, async () => {
    while (queue.length) {
      const name = queue.shift();
      const result = found.has(name) ? await candidate(found.get(name), review.list[name], readPage) : { drop: 'no longer in the registry' };
      const listed = result.entry && (byHand.get(sameUrl(result.entry.url)) ?? byHand.get(result.entry.id));
      if (listed) dropped.push([name, `already listed by hand as ${listed}`]);
      else if (result.entry) entries.push(result.entry);
      else dropped.push([name, result.drop]);
    }
  }));
  entries.sort((a, b) => (a.registry < b.registry ? -1 : 1));
  const owner = new Map();
  const clashes = entries.filter(entry => {
    const taken = owner.get(entry.id);
    owner.set(entry.id, entry.registry);
    return taken || !/^[a-z][a-z0-9-]{1,63}$/.test(entry.id ?? '');
  });
  if (clashes.length) throw new Error(`give these an id of their own in the review file: ${clashes.map(entry => `${entry.registry} (${entry.id})`).join(', ')}`);
  writeCandidates(options, entries, dropped);
}

function writeCandidates(options, entries, dropped) {
  fs.writeFileSync(path.join(options.work, 'catalog.json'), `${JSON.stringify({ version: 2, connections: entries }, null, 2)}\n`);
  for (const [name, reason] of dropped.sort()) console.log(`${name}: ${reason}`);
  console.log(`\n${entries.length} candidates, ${dropped.length} dropped`);
  for (const [reason, count] of tally(dropped.map(([, reason]) => reason.replace(/ as .*/, '')))) console.log(`${String(count).padStart(5)}  ${reason}`);
}

async function selectVendors(options) {
  const vendors = readVendors(options.vendors);
  const others = loadCatalog(options.catalog).connections.filter(entry => entry.registry || !vendors.list[entry.id]);
  const taken = new Map(others.flatMap(entry => [[entry.id, entry.id], [sameUrl(entry.url), entry.id]]));
  fs.mkdirSync(options.work, { recursive: true });
  const readPage = pageReader();
  const entries = [];
  const dropped = [];
  const queue = Object.keys(vendors.list).sort();
  await Promise.all(Array.from({ length: options.jobs }, async () => {
    while (queue.length) {
      const id = queue.shift();
      const listed = taken.get(id) ?? taken.get(sameUrl(vendors.list[id].url));
      const result = listed ? { drop: `already listed as ${listed}` } : await documented(id, vendors.list[id], readPage);
      if (result.entry) entries.push(result.entry); else dropped.push([id, result.drop]);
    }
  }));
  entries.sort((a, b) => (a.id < b.id ? -1 : 1));
  writeCandidates(options, entries, dropped);
}

function reviewNames(options) {
  const review = fs.existsSync(options.review) ? readReview(options.review) : { list: {}, skip: {} };
  const names = options.names && new Set(JSON.parse(fs.readFileSync(options.names, 'utf8')));
  const reasons = [];
  for (const entry of readRegistry(options.registry)) {
    const { name, title, description, websiteUrl } = entry.server;
    if ((names && !names.has(name)) || review.list[name] || review.skip[name]) continue;
    const verdict = judge(entry);
    reasons.push(verdict.drop ?? 'open to a decision');
    if (!verdict.drop) console.log(JSON.stringify({ registry: name, id: proposeId(name), name: cleanName(title ?? ''), summary: cleanSummary(description, cleanName(title ?? '')), url: verdict.url, website: websiteUrl ?? null,
      ...(verdict.elsewhere ? { elsewhere: true } : {}) }));
  }
  for (const [reason, count] of tally(reasons)) console.error(`${String(count).padStart(5)}  ${reason}`);
}

// Safe to run again: an entry already listed is updated in place, and one the
// review no longer lists is taken out with its evidence.
function add(options) {
  const review = readReview(options.review);
  const vendors = readVendors(options.vendors);
  const catalog = loadCatalog(options.catalog);
  const candidates = loadCatalog(path.join(options.work, 'catalog.json')).connections;
  const found = readChecks(options.work);
  const rows = new Map(found.listed.map(row => [row.id, row]));
  const receipts = new Map(readReceipts(options.work).map(receipt => [receipt.id, receipt]));
  const checks = readChecks(options.evidence);
  const kept = new Set(vendors.kept);
  // Without the vendor review nobody can tell which entries it added.
  const decided = entry => (entry.registry ? Boolean(review.list[entry.registry]) : !kept.size || kept.has(entry.id) || Boolean(vendors.list[entry.id]));
  const dropped = catalog.connections.filter(entry => !decided(entry)).map(entry => entry.id);
  catalog.connections = catalog.connections.filter(entry => !dropped.includes(entry.id));
  checks.listed = checks.listed.filter(row => !dropped.includes(row.id));
  checks.left_out = checks.left_out.filter(row => (row.registry ? review.list[row.registry] : vendors.list[row.id]));
  for (const id of dropped) fs.rmSync(path.join(options.evidence, `${id}.json`), { force: true });
  const keyOf = entry => entry.registry ?? entry.id;
  const position = new Map(catalog.connections.map((entry, index) => [keyOf(entry), index]));
  const reasons = [];
  let listed = 0;
  for (const entry of candidates) {
    const row = rows.get(entry.id);
    if (row?.url !== entry.url) { reasons.push('not checked yet'); continue; }
    const receipt = receipts.get(entry.id);
    const result = settle(entry, receipt, row);
    checks.listed = checks.listed.filter(known => known.id !== entry.id);
    checks.left_out = checks.left_out.filter(known => keyOf(known) !== keyOf(entry));
    const at = position.get(keyOf(entry));
    if (result.reason) {
      reasons.push(result.reason);
      // A listed entry is only ever taken off by the check that follows it.
      if (at === undefined) checks.left_out.push({ id: entry.id, ...(entry.registry ? { registry: entry.registry } : {}), url: entry.url, reason: result.reason,
        ...(row.detail && (row.answer === 'none' || result.reason === 'the client run failed' || (row.answer === 'sign-in' && row.route === 'unusable')) ? { detail: row.detail } : {}), since: row.since });
      continue;
    }
    const known = catalog.connections[at];
    const finished = listing({ ...entry, ...(known ? { featured: known.featured, note: entry.registry ? known.note : entry.note, enabledTools: known.enabledTools } : {}) }, result);
    if (at === undefined) catalog.connections.push(finished); else catalog.connections[at] = finished;
    // A server listed with a sign-in is not run without one, so that part of the finding does not carry over.
    const { run, detail, refuses, ...found } = row;
    checks.listed.push(result.auth === 'none' ? row : { ...found, ...(result.auth === 'bearer' ? { refuses } : {}) });
    if (result.status === 'qualified') fs.copyFileSync(path.join(options.work, `${entry.id}.json`), path.join(options.evidence, `${entry.id}.json`));
    listed += 1;
  }
  // A server the registry could not vouch for may be listed from its vendor's own documentation.
  const listedUrls = new Set(catalog.connections.map(entry => entry.url));
  checks.left_out = checks.left_out.filter(row => !listedUrls.has(row.url));
  checks.checked_at ??= found.checked_at;
  const byId = (a, b) => (a.id < b.id ? -1 : 1);
  const own = catalog.connections.filter(entry => !entry.registry && !vendors.list[entry.id]);
  catalog.connections = [...own, ...catalog.connections.filter(entry => !entry.registry && vendors.list[entry.id]).sort(byId), ...catalog.connections.filter(entry => entry.registry).sort(byId)];
  fs.writeFileSync(options.catalog, `${JSON.stringify(catalog, null, 2)}\n`);
  writeChecks(options.evidence, checks);
  console.log(`${candidates.length} candidates, ${listed} listed, ${reasons.length} left out${dropped.length ? `, ${dropped.length} taken out: ${dropped.join(', ')}` : ''}`);
  for (const [reason, count] of tally(reasons)) console.log(`${String(count).padStart(5)}  ${reason}`);
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'fetch') {
    const out = options.registry ?? path.join(options.work, 'registry.jsonl');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    console.log(`${await fetchRegistry(REGISTRY, out)} entries in ${out}`);
    return 0;
  }
  if (command === 'add') { add(options); return 0; }
  if (command === 'vendors') { await selectVendors(options); return 0; }
  if (!['review', 'select'].includes(command)) throw new Error('use fetch, review, select, vendors or add');
  options.registry ??= path.join(options.work, 'registry.jsonl');
  if (command === 'review') reviewNames(options); else await select(options);
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; }, error => { console.error(`error: ${error.message}`); process.exitCode = 2; });
}
