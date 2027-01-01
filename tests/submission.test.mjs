import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect, snapshot } from '../scripts/scan-submission.mjs';

const owner = {
  name: 'Example', githubAccountId: '8123', plugins: ['demo'], expiresAt: 3600,
  review: 'https://github.com/codewhale-hq/codewhale-plugin-marketplace/pull/1',
};
const local = { name: 'demo', version: '1.0.0', author: owner.name, source: 'path:plugins/demo' };
const remote = { ...local, name: 'other', source: 'https://cdn.example.invalid/plugin.tgz', sha256: 'a'.repeat(64) };

function put(tree, path, content) {
  const data = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content));
  const hash = createHash('sha256').update(data).digest('hex');
  tree.files.set(path, { path, data, hash, size: data.length, mode: '100644' });
  return tree;
}

function fixture(owners = []) {
  const tree = { files: new Map(), sha: '0'.repeat(40), otherTree: 'initial' };
  put(tree, 'publishers.json', { schema_version: 1, publishers: owners });
  put(tree, 'marketplace.json', { name: 'fixture', plugins: [local, remote] });
  put(tree, 'plugins/demo/plugin.json', { ...local, author: { name: owner.name } });
  put(tree, 'plugins/demo/README.md', 'Example');
  put(tree, 'plugins/demo/LICENSE', 'Example');
  return tree;
}

test('changed bytes are reviewed without importing the candidate or fetching remote pins', () => {
  const changed = put(fixture([owner]), 'plugins/demo/tool.mjs', 'throw new Error("never execute")');
  const base = fixture([owner]);
  const report = inspect(base, changed, '8123', 3599);
  assert.equal(report.packages, 2);
  assert.equal(report.changed.length, 1);
  assert.equal(report.changed[0].tier, 'verified');
  assert.equal(report.changed[0].review, owner.review);
  assert.match(report.changed[0].digest, /^[0-9a-f]{64}$/u);
  for (const [id, now] of [['8124', 3599], ['8123', 3600], [undefined, 0]]) {
    assert.equal(inspect(base, changed, id, now).changed[0].tier, 'community');
  }
  assert.throws(() => inspect(base, changed, 'Example'), /submitter/);
  assert.deepEqual(inspect(base, base, '8123', 0).changed, []);
});

test('a reviewed account cannot claim other IDs or a different publisher name', () => {
  for (const row of [{ ...owner, plugins: ['other'] }, { ...owner, name: 'Someone else' }]) {
    const candidate = put(fixture([row]), 'plugins/demo/README.md', 'Updated');
    assert.equal(inspect(fixture([row]), candidate, '8123', 0).changed[0].tier, 'community');
  }
});

test('register changes require a separate review and cannot confer a tier on the same submission', () => {
  const proposed = fixture([owner]);
  const report = inspect(fixture(), proposed, '8123', 0);
  assert.equal(report.registryChanged, true);
  assert.deepEqual(report.changed, []);
  assert.throws(() => inspect(fixture(), { ...proposed, otherTree: 'edited' }), /separately/);
  put(proposed, 'plugins/demo/README.md', 'Updated');
  assert.throws(() => inspect(fixture(), proposed, '8123', 0), /separately/);
  assert.throws(() => inspect(fixture(), fixture([owner, owner])), /multiply assigned/);
  for (const invalid of [{ githubAccountId: 8123 }, { expiresAt: null }, { review: 'https://example.invalid/pull/1' }]) {
    assert.throws(() => inspect(fixture(), fixture([{ ...owner, ...invalid }])), /publisher review/);
  }
});

test('manifest identity, publisher claims, package completeness and size are checked', () => {
  for (const [file, content, message] of [
    ['plugin.json', { ...local, version: '9.9.9' }, /identity/],
    ['plugin.json', { ...local, verified: true }, /status/],
    ['LICENSE', '', /Missing/],
    ['tool.mjs', 'x'.repeat(5 * 1024 * 1024), /install cap/],
  ]) {
    assert.throws(() => inspect(fixture(), put(fixture(), 'plugins/demo/' + file, content)), message);
  }
  const badge = { name: 'fixture', plugins: [{ ...local, tier: 'verified' }] };
  assert.throws(() => inspect(fixture(), put(fixture(), 'marketplace.json', badge)), /status/);
});

test('static file checks reject embedded credentials without printing values', () => {
  for (const [file, content, message] of [
    ['package.json', { scripts: { postinstall: 'example' } }, /lifecycle/],
    ['credentials.txt', '-----BEGIN PRIVATE KEY-----\n' + 'X'.repeat(32), /key or token/],
    ['.mcp.json', { headers: { Authorization: 'test-marker' } }, /host-owned/],
    ['mcp.json', { env: { API_KEY: 'test-marker' } }, /host-owned/],
    ['logo.png', 'invalid', /PNG/],
    ['tool', 'version https://git-lfs.github.com/spec/v1', /LFS/],
    ['tool', '\0', /binary/],
  ]) {
    assert.throws(() => inspect(fixture(), put(fixture(), 'plugins/demo/' + file, content)),
      error => message.test(error.message) && !error.message.includes('test-marker'));
  }
});

test('remote sources require canonical pinned HTTPS archives and removals are visible', () => {
  const check = plugins => inspect(fixture(), put(fixture(), 'marketplace.json', { name: 'fixture', plugins }));
  for (const invalid of [{ source: 'http://example.invalid/a' }, { source: remote.source + '?key=bad' }, { sha256: '' }]) {
    assert.throws(() => check([local, { ...remote, ...invalid }]), /HTTPS archive/);
  }
  assert.equal(check([local, { ...remote, sha256: 'b'.repeat(64) }]).changed[0].kind, 'remote-pin');
  assert.deepEqual(check([local]).removed, ['other']);
});

test('Git snapshots read only the pinned commit and reject links and private paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cw-pr-snapshot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=' + join(dir, 'no-hooks'), '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: dir, encoding: 'utf8', env }).trim();
  git('init', '-q');
  writeFileSync(join(dir, 'marketplace.json'), '{}');
  git('add', 'marketplace.json');
  git('commit', '-qm', 'Fixture', '--no-gpg-sign');
  const sha = git('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'marketplace.json'), 'uncommitted');
  const base = snapshot(dir, sha);
  assert.equal(base.files.get('marketplace.json').data.toString(), '{}');
  assert.throws(() => snapshot(dir, '1'.repeat(40)), /revision/);
  for (const [mode, path, message] of [
    ['120000', 'plugins/demo/link', /links/],
    ['100644', 'plugins/demo/.env', /private/],
  ]) {
    git('update-index', '--add', '--cacheinfo', mode, base.files.get('marketplace.json').hash, path);
    git('commit', '-qm', 'Fixture entry', '--no-gpg-sign');
    assert.throws(() => snapshot(dir), message);
    git('update-index', '--force-remove', path);
  }
});
