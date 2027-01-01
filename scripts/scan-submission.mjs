import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cap = 5 * 1024 * 1024;
const names = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/u;
const account = /^[1-9][0-9]{0,19}$/u;
const review = /^https:\/\/github\.com\/codewhale-hq\/codewhale-plugin-marketplace\/pull\/[1-9][0-9]*$/u;
const privateName = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.git|node_modules|credentials\.json|id_rsa|id_ed25519|.*\.(?:pem|key|pfx|p12|exe|dll|node|so|dylib|zip|tar|tgz|gz))$/iu;
const secret = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----(?:\s|\\n)+[a-zA-Z0-9+/]{16,}|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{70,}|npm_[A-Za-z0-9]{36,})\b/u;
const control = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exact(value, fields) {
  return object(value) && Object.keys(value).sort().join(',') === fields;
}

function json(data, label) {
  try { return JSON.parse(utf8.decode(data)); }
  catch { throw new Error('Invalid JSON in ' + label); }
}

function git(dir, args, input, maxBuffer = 1024 * 1024) {
  try {
    return execFileSync('git', ['--no-replace-objects', ...args], {
      cwd: dir, input, maxBuffer, timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    });
  } catch { throw new Error('Cannot read the bounded Git snapshot'); }
}

export function snapshot(dir, expected) {
  const sha = git(dir, ['rev-parse', '--verify', 'HEAD']).toString().trim();
  check(/^[a-f0-9]{40}$/u.test(sha) && (!expected || expected === sha), 'Unexpected checkout revision');
  const listing = git(dir, ['ls-tree', '-rlz', sha, '--', 'marketplace.json', 'publishers.json', 'plugins', 'skills'], undefined, 4 * cap);
  const rows = utf8.decode(listing).split('\0').filter(Boolean);
  check(rows.length <= 20_000, 'Too many submission files');
  const seen = new Set();
  let bytes = 0;
  const entries = rows.map(row => {
    const match = /^(100644|100755) blob ([a-f0-9]{40}) +(\d+)\t(.+)$/u.exec(row);
    check(match, 'Remove links and submodules from submission files');
    const [, mode, hash, size, path] = match;
    const key = path.normalize('NFC').toLowerCase();
    check(!control.test(path) && !/[\\:]/u.test(path) && path.length <= 512 &&
      !path.split('/').some(p => privateName.test(p) || /[. ]$/u.test(p)) && !seen.has(key),
    'Remove unsafe, private or duplicate paths from submission files');
    seen.add(key);
    bytes += Number(size);
    check(Number(size) <= cap && bytes <= 24 * cap, 'Submission exceeds the static review size limit');
    return { path, hash, size: Number(size), mode };
  });
  const batch = git(dir, ['cat-file', '--batch'], entries.map(e => e.hash + '\n').join(''), bytes + entries.length * 100 + 1);
  let position = 0;
  const files = new Map();
  for (const entry of entries) {
    const newline = batch.indexOf(10, position);
    check(newline > position && batch.toString('ascii', position, newline) === entry.hash + ' blob ' + entry.size,
      'Unexpected Git object');
    const data = batch.subarray(newline + 1, newline + 1 + entry.size);
    position = newline + 1 + entry.size;
    check(batch[position++] === 10, 'Truncated Git object');
    files.set(entry.path, { ...entry, data });
  }
  check(position === batch.length, 'Unexpected Git response');
  // A register update must stand alone, including changes outside package paths.
  const rootEntries = utf8.decode(git(dir, ['ls-tree', '-z', sha])).split('\0');
  const otherTree = rootEntries.filter(row => row.split('\t').slice(1).join('\t') !== 'publishers.json').join('\0');
  return { sha, files, otherTree };
}

function publishers(files) {
  const source = files.get('publishers.json');
  check(source, 'Missing publisher register');
  const registry = json(source.data, 'publisher register');
  check(exact(registry, 'publishers,schema_version') && registry.schema_version === 1 && Array.isArray(registry.publishers),
    'Invalid publisher register');
  const owners = new Map();
  for (const row of registry.publishers) {
    check(exact(row, 'expiresAt,githubAccountId,name,plugins,review') &&
      typeof row.githubAccountId === 'string' && account.test(row.githubAccountId) &&
      typeof row.name === 'string' && row.name === row.name.trim() && row.name.length > 0 && row.name.length <= 128 && !control.test(row.name) &&
      Number.isSafeInteger(row.expiresAt) && row.expiresAt > 0 && typeof row.review === 'string' && review.test(row.review) &&
      Array.isArray(row.plugins) && row.plugins.length, 'Invalid publisher review');
    for (const id of row.plugins) {
      check(typeof id === 'string' && names.test(id) && !owners.has(id), 'Invalid or multiply assigned plugin ID');
      owners.set(id, row);
    }
  }
  return owners;
}

function scanFile({ path, data }) {
  check(!secret.test(data.toString('latin1')), 'Remove private key or token material before submission');
  if (/\.png$/iu.test(path)) {
    check(data.length >= 45 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      data.toString('latin1', 12, 16) === 'IHDR' && data.subarray(-8, -4).toString('latin1') === 'IEND',
    'Invalid PNG signature');
    return;
  }
  let text;
  try { text = utf8.decode(data); } catch { throw new Error('Remove opaque binary files'); }
  check(!text.includes('\0') && !text.startsWith('version https://git-lfs.github.com/spec/'), 'Remove binary files and LFS pointers');
  if (path.endsWith('/package.json')) {
    const pkg = json(data, 'package.json');
    check(!['preinstall', 'install', 'postinstall', 'prepare'].some(key => Object.hasOwn(pkg?.scripts ?? {}, key)),
      'Remove installation lifecycle scripts');
  }
  if (path.endsWith('/mcp.json') || path.endsWith('/.mcp.json')) {
    const mcp = json(data, 'MCP configuration');
    const config = JSON.stringify(mcp);
    check(!/"(?:authorization|proxy-authorization|x-api-key|api_key|password|client_secret|access_token|refresh_token|bearer_token)"\s*:/iu.test(config),
      'Use host-owned authorization instead of embedded MCP credentials');
  }
}

function catalog(files) {
  const doc = json(files.get('marketplace.json')?.data, 'marketplace.json');
  check(typeof doc?.name === 'string' && doc.name.trim() && Array.isArray(doc.plugins) &&
    doc.plugins.length > 0 && doc.plugins.length <= 2048, 'Expected a named catalog with 1 to 2,048 plugins');
  const entries = new Map();
  for (const item of doc.plugins) {
    check(object(item) && typeof item.name === 'string' && names.test(item.name) && !entries.has(item.name), 'Invalid or duplicate catalog ID');
    check(!Object.keys(item).some(key => /publisher|verified|tier|trusted/iu.test(key)), 'Catalog rows cannot grant publisher status');
    check(typeof item.author === 'string' && item.author.trim() && !control.test(item.author) && item.author.length <= 128,
      'Provide a publisher name');
    check(typeof item.source === 'string' && typeof item.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/u.test(item.version),
      'Each plugin needs a version and source');
    const digest = createHash('sha256').update(JSON.stringify(item));
    let kind = 'remote-pin';
    if (item.source.startsWith('path:')) {
      kind = 'local-files';
      const dir = item.name === 'codewhale-skills' ? 'skills' : 'plugins/' + item.name;
      check(item.source === 'path:' + dir && item.sha256 === undefined, 'Unexpected local source or archive pin');
      const inside = [...files.values()].filter(file => file.path.startsWith(dir + '/'));
      check(inside.reduce((n, f) => n + f.size, 0) <= cap, 'Plugin exceeds the 5 MiB install cap');
      for (const file of inside) digest.update(JSON.stringify([file.path, file.mode, file.hash]));
      for (const required of ['README.md', 'LICENSE', 'plugin.json']) {
        check(files.get(dir + '/' + required)?.size > 0, 'Missing plugin manifest, README or license');
      }
      const manifest = json(files.get(dir + '/plugin.json').data, 'plugin.json');
      check(manifest?.name === item.name && manifest.version === item.version &&
        (manifest.author?.name ?? manifest.author) === item.author, 'Manifest and catalog identity differ');
      check(!Object.keys(manifest).some(key => /^(?:verified|tier|trusted|publisher_verified)$/iu.test(key)),
        'Package manifests cannot grant publisher status');
    } else {
      check(URL.canParse(item.source), 'Invalid remote archive URL');
      const url = new URL(item.source);
      check(url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search &&
        url.href === item.source && typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(item.sha256),
      'Remote submissions require a public HTTPS archive and SHA-256');
    }
    entries.set(item.name, { name: item.name, author: item.author, kind, digest: digest.digest('hex') });
  }
  for (const path of files.keys()) {
    const id = /^plugins\/([^/]+)\//u.exec(path)?.[1];
    if (id && id !== 'samples') check(entries.get(id)?.kind === 'local-files', 'Unlisted local package');
  }
  return entries;
}

export function inspect(base, candidate, actorId, now = Math.floor(Date.now() / 1000)) {
  check(actorId === undefined || (typeof actorId === 'string' && account.test(actorId)), 'Invalid GitHub submitter ID');
  const approved = publishers(base.files);
  publishers(candidate.files);
  for (const file of candidate.files.values()) scanFile(file);
  const before = catalog(base.files);
  const after = catalog(candidate.files);
  const registryChanged = base.files.get('publishers.json').hash !== candidate.files.get('publishers.json').hash;
  const changed = [];
  for (const entry of after.values()) {
    if (entry.digest === before.get(entry.name)?.digest) continue;
    const owner = approved.get(entry.name);
    const verified = owner && owner.expiresAt > now && owner.githubAccountId === actorId && owner.name === entry.author;
    changed.push({ id: entry.name, kind: entry.kind, digest: entry.digest, tier: verified ? 'verified' : 'community',
      ...(verified ? { review: owner.review } : {}) });
  }
  const removed = [...before.keys()].filter(id => !after.has(id));
  check(!registryChanged || (base.otherTree === candidate.otherTree && !changed.length && !removed.length),
    'Submit publisher reviews separately from other changes');
  return { base: base.sha, candidate: candidate.sha, actorId: actorId ?? null, registryChanged,
    packages: after.size, files: candidate.files.size, changed, removed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , directory, baseSha, candidateSha, actorId] = process.argv;
    if (directory) check(baseSha && candidateSha && actorId, 'Supply candidate directory, base SHA, candidate SHA and submitter ID');
    const base = snapshot(root, baseSha);
    const candidate = directory ? snapshot(resolve(directory), candidateSha) : base;
    console.log(JSON.stringify(inspect(base, candidate, actorId), null, 2));
  } catch (error) {
    console.error('Submission check failed:', error.message);
    process.exitCode = 1;
  }
}
