import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assemble, prepare } from '../scripts/release-index.mjs';

test('assemble a complete release from tracked files and a detached test signature', t => {
  const home = mkdtempSync(join(tmpdir(), 'cw-release-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const output = join(home, 'release');
  const base = 'https://cdn.example.invalid/plugins/';
  const now = Math.floor(Date.now() / 1000);
  const release = prepare(output, base, 42, now);
  const repeat = prepare(join(home, 'repeat'), base, 42, now);
  assert.deepEqual(release, repeat);
  const payload = readFileSync(join(output, 'payload.json'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ format: 'pem', type: 'spki' });
  assert.throws(() => assemble(output, key, sign(null, Buffer.from('different'), privateKey)), /Signature/);
  const info = assemble(output, key, sign(null, payload, privateKey));
  const envelope = JSON.parse(readFileSync(join(output, 'index.json')));
  const body = Buffer.from(envelope.payload, 'base64url');
  assert.ok(verify(null, body, publicKey, Buffer.from(envelope.signature, 'base64url')));
  assert.deepEqual(body, payload);
  assert.equal(info.publicKey, publicKey.export({ format: 'jwk' }).x);
  const { catalog } = JSON.parse(body);
  assert.equal(catalog.plugins.length, release.count);
  assert.ok(release.archives > 0);
  for (const item of catalog.plugins) {
    assert.match(item.source, /^https:\/\//u);
    assert.match(item.sha256, /^[0-9a-f]{64}$/u);
    if (item.source.startsWith(base)) {
      const archive = readFileSync(join(output, item.sha256 + '.tar.gz'));
      assert.equal(createHash('sha256').update(archive).digest('hex'), item.sha256);
    }
  }
});

test('requires HTTPS with no credentials and an increasing serial', () => {
  for (const base of ['file:///root/', 'https://a:b@cdn.example.invalid/', 'https://cdn.example.invalid/?q=a']) {
    assert.throws(() => prepare('unused', base, 1), /HTTPS/);
  }
  assert.throws(() => prepare('unused', 'https://cdn.example.invalid/', 0), /positive/);
});
