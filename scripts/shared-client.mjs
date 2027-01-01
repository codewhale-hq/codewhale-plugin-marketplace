#!/usr/bin/env node
// The services that may sign in with Codewhale's shared client document although
// they do not promise to name themselves in the answer (RFC 9207).
//
//   check   hold connections/shared-client-review.json to the catalog (default)
//   scan    read every service's public sign-in metadata, say which ones need the
//           exception and are not decided, and read each listed page again
//
// Every service sees the same client and callback. Without that promise a hostile
// service can send a person on to another one and collect the answer. Being in the
// catalog is no evidence against that: anyone can publish to the MCP Registry. So
// a person looks at each service first, and the record keeps what they found and
// which sign-in service it was. Clients allow the exception for that address and
// that issuer only.
//
// `scan` sends no credential, registers nothing and signs in nowhere.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicHttps, registrable, request, signInRoute, validIssuer } from './connection-preflight.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FIELDS = { list: ['url', 'issuer', 'docs', 'sign_in_run_by', 'reason', 'read_on'], skip: ['url', 'issuer', 'reason', 'read_on'] };
const site = url => registrable(new URL(url).hostname);
const says = value => typeof value === 'string' && value.trim().length >= 10;

export function sharedClientProblems(review, connections, today = new Date().toISOString().slice(0, 10)) {
  const problems = [];
  const byId = new Map(connections.map(entry => [entry.id, entry]));
  for (const part of Object.keys(review)) if (!FIELDS[part]) problems.push(`${part} is not a part of the record`);
  for (const [part, fields] of Object.entries(FIELDS)) {
    const rows = review[part];
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) { problems.push(`${part} is missing`); continue; }
    for (const [id, row] of Object.entries(rows)) {
      const bad = why => problems.push(`${id}: ${why}`);
      const entry = byId.get(id);
      if (!entry) { bad('is not in the catalog'); continue; }
      if (part === 'skip' && review.list?.[id]) bad('is both listed and skipped');
      for (const field of fields) if (row?.[field] === undefined) bad(`has no ${field}`);
      for (const field of Object.keys(row ?? {})) if (!fields.includes(field) && !(part === 'list' && field === 'docs_elsewhere')) bad(`has an unknown field ${field}`);
      if (row.url !== entry.url) bad(`the record is for ${row.url}, the catalog has ${entry.url}`);
      if (!says(row.reason)) bad('gives no reason');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.read_on ?? '') || Number.isNaN(Date.parse(row.read_on)) || row.read_on > today) bad('has no day it was read on');
      if (!validIssuer(row.issuer)) { bad('its issuer is not a public https address'); continue; }
      if (part === 'skip') continue;
      if (!says(row.sign_in_run_by)) bad('does not say who runs its sign-in service');
      if (site(row.issuer) !== site(entry.url)) bad('its sign-in service is on another domain');
      if (!publicHttps(row.docs)) bad('its page is not a public https address');
      else if (new URL(row.docs).hostname === new URL(entry.url).hostname && new URL(entry.url).hostname.startsWith('mcp.')) bad('its page is the server itself, not the vendor');
      else if (site(row.docs) !== site(entry.url) && !says(row.docs_elsewhere)) bad('its page is on another domain and nothing says why');
    }
  }
  return problems;
}

export const needsException = way => way.route === 'document' && way.issuer_in_response === false;

async function scan(review, connections, jobs = 16) {
  const queue = [...connections], needed = [], wrong = [];
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const known = review.list[entry.id];
      let way = await signInRoute(entry.url);
      if (!way.issuer && entry.auth === 'oauth') {
        const hello = await request('GET', entry.url, { headers: { Accept: 'text/event-stream' } });
        const advertised = hello.headers?.get('www-authenticate')?.match(/resource_metadata="?([^",\s]+)/)?.[1];
        if (advertised) way = await signInRoute(entry.url, advertised);
      }
      if (needsException(way)) needed.push(`${entry.id.padEnd(20)} ${known ? 'listed' : review.skip[entry.id] ? 'skipped' : 'NOT DECIDED'}  ${way.issuer}`);
      if (!known) continue;
      if (!needsException(way)) wrong.push(`${entry.id}: no longer needs the exception, or did not answer (${way.route})`);
      else if (way.issuer !== known.issuer) wrong.push(`${entry.id}: its sign-in service is now ${way.issuer}, not ${known.issuer}`);
      const page = (await request('GET', known.docs)).text?.replaceAll('\\/', '/') ?? '';
      if (!page.includes(entry.url.replace(/^https:\/\/|\/$/g, ''))) wrong.push(`${entry.id}: ${known.docs} does not show this address to a plain read`);
    }
  }));
  console.log(`${needed.length} of ${connections.length} need the exception:\n${needed.sort().join('\n')}`);
  if (wrong.length) console.log(`\nLook again:\n${wrong.sort().join('\n')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, 'connections', file), 'utf8'));
  const review = read('shared-client-review.json'), { connections } = read('catalog.json');
  const command = process.argv[2] ?? 'check';
  const problems = sharedClientProblems(review, connections);
  for (const problem of problems) console.error(`shared-client-review.json: ${problem}`);
  if (problems.length) process.exitCode = 1;
  else if (command === 'scan') await scan(review, connections);
  else if (command === 'check') console.log(`shared-client-review.json: ${Object.keys(review.list).length} listed, ${Object.keys(review.skip).length} skipped, all as in the catalog`);
  else { console.error('Usage: connections:shared-client [check | scan]'); process.exitCode = 1; }
}
