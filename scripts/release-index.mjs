#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const format = 'codewhale-marketplace-v1';
const digest = (data) => createHash('sha256').update(data).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 * 1024 });

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function prepare(directory, base, sequence, now = Math.floor(Date.now() / 1000)) {
  const cdn = new URL(base);
  check(cdn.protocol === 'https:' && !cdn.username && !cdn.password && !cdn.search &&
    !cdn.hash && cdn.href === base && base.endsWith('/'), 'Use a public HTTPS directory');
  check(Number.isSafeInteger(sequence) && sequence > 0, 'Use an increasing positive sequence number');
  const commit = git('rev-parse', 'HEAD').toString().trim();
  const timestamp = git('show', '-s', '--format=%cI', commit).toString().trim();
  const catalog = JSON.parse(git('show', commit + ':marketplace.json'));
  const seen = new Set();
  const files = new Map();
  for (const plugin of catalog.plugins) {
    check(/^[a-z0-9][a-z0-9.-]*$/u.test(plugin.name) && !seen.has(plugin.name) && plugin.version,
      'Every plugin needs a unique name and version');
    seen.add(plugin.name);
    if (plugin.source.startsWith('path:')) {
      const folder = plugin.source.slice(5);
      check(folder === (plugin.name === 'codewhale-skills' ? 'skills' : 'plugins/' + plugin.name), 'Unexpected local plugin folder');
      const entries = git('ls-tree', '-r', '-z', commit + ':' + folder).toString().split('\0').filter(Boolean);
      check(entries.length && entries.every(row => /^100(644|755) blob /u.test(row) &&
        !/(?:\t|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|[^/]+\.(?:pem|key))$/iu.test(row)),
      'Remove links, submodules and private files before packaging ' + plugin.name);
      const bytes = git('archive', '--format=tar.gz', '--prefix=package/', '--mtime=' + timestamp, commit + ':' + folder);
      plugin.sha256 = digest(bytes);
      const name = plugin.sha256 + '.tar.gz';
      files.set(name, bytes);
      plugin.source = new URL(name, cdn).href;
    }
    const url = new URL(plugin.source);
    check(url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search &&
      /^[a-f0-9]{64}$/u.test(plugin.sha256), 'Every archive needs HTTPS and a SHA-256 digest');
  }
  check(seen.size > 0, 'Refusing an empty release');
  const payload = Buffer.from(JSON.stringify({ format, sequence, issued: now, expires: now + 7 * 86400, commit, catalog }));
  mkdirSync(directory);
  for (const [file, bytes] of files) writeFileSync(join(directory, file), bytes, { flag: 'wx' });
  writeFileSync(join(directory, 'payload.json'), payload, { flag: 'wx' });
  return { commit, sequence, count: seen.size, archives: files.size, payloadSha256: digest(payload) };
}

export function assemble(directory, publicPem, signature) {
  const key = createPublicKey(publicPem);
  check(key.asymmetricKeyType === 'ed25519', 'Expected an Ed25519 public key');
  const payload = readFileSync(join(directory, 'payload.json'));
  check(verify(null, payload, key, signature), 'Signature did not verify');
  const data = JSON.parse(payload);
  const now = Math.floor(Date.now() / 1000);
  check(data.format === format && data.issued <= now && data.expires > now &&
    data.expires - data.issued <= 7 * 86400, 'Release is outside the publication window');
  const envelope = { payload: payload.toString('base64url'), signature: signature.toString('base64url') };
  writeFileSync(join(directory, 'index.json'), JSON.stringify(envelope) + '\n', { flag: 'wx' });
  return { publicKey: key.export({ format: 'jwk' }).x, sequence: data.sequence, expires: data.expires };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , action, out, first, second] = process.argv;
  if (action === 'prepare') console.log(prepare(out, first, Number(second)));
  else if (action === 'assemble') console.log(assemble(out, readFileSync(first), readFileSync(second)));
  else throw new Error('Use prepare <output> <https-directory> <sequence> or assemble <output> <public.pem> <signature.bin>');
}
