import assert from 'node:assert/strict';
import test from 'node:test';
import { tokenEnv, tokenProblem } from '../scripts/connection-token.mjs';

const url = 'https://acme.com/settings/keys';
const header = (extra = {}) => ({ url, headers: [{ name: 'X-Api-Key', ...extra }] });

test('a key can go in the usual header, in one of its own, or in several', () => {
  assert.equal(tokenProblem({ url }), null);
  assert.equal(tokenProblem(header()), null);
  assert.equal(tokenProblem({ url, headers: [{ name: 'Authorization', scheme: 'Token' }] }), null);
  assert.equal(tokenProblem({ url, headers: [{ name: 'DD-API-KEY', label: 'API key' }, { name: 'DD-APPLICATION-KEY', label: 'Application key' }] }), null);
});

test('the page where a person makes a key is a plain https address', () => {
  for (const address of [undefined, 'settings', 'http://acme.com/keys', 'https://user:pass@acme.com/keys', 'https://acme.com/keys#new']) assert.match(tokenProblem({ url: address }), /^token\.url is not/, String(address));
});

test('a key is never put in a header that carries the request, a proxy or the transport', () => {
  for (const name of ['Host', 'cookie', 'Content-Type', 'Accept', 'User-Agent', 'Connection', 'Content-Length', 'Transfer-Encoding', 'Origin', 'Forwarded', 'Mcp-Session-Id', 'Proxy-Authorization', 'Sec-Fetch-Site', 'X-Forwarded-For', 'X Key', 'X-Key:', 'X-Key\r\nHost', '']) {
    assert.match(tokenProblem(header({ name })), /a key cannot be sent in/, JSON.stringify(name));
  }
});

test('a description nobody could follow is refused', () => {
  const several = count => ({ url, headers: Array.from({ length: count }, (_, index) => ({ name: `X-Key-${index}`, label: `Key ${index}` })) });
  assert.equal(tokenProblem(several(4)), null);
  for (const token of [null, 'key', [], several(0), several(5), { url, headers: {} }]) assert.ok(tokenProblem(token), JSON.stringify(token));
  assert.match(tokenProblem({ url, value: 'x' }), /nobody reads/);
  assert.match(tokenProblem(header({ value: 'x' })), /nobody reads/);
  assert.match(tokenProblem({ url, headers: [{ name: 'X-Key', label: 'One' }, { name: 'x-key', label: 'Two' }] }), /named twice/);
  assert.match(tokenProblem({ url, headers: [{ name: 'X-Id', label: 'Id' }, { name: 'X-Secret' }] }), /needs a label/);
  assert.match(tokenProblem(header({ scheme: 'Api Key' })), /not a scheme/);
  assert.match(tokenProblem(header({ label: 'x'.repeat(41) })), /not a label/);
  assert.match(tokenProblem({ url, headers: [{ name: 'authorization', scheme: 'bearer' }] }), /leave headers out/);
});

test('the terminal reads the key from a variable named after the service', () => {
  assert.equal(tokenEnv({ id: 'learning-commons' }), 'LEARNING_COMMONS_API_KEY');
  assert.equal(tokenEnv({ id: 'github', env: 'GITHUB_PERSONAL_ACCESS_TOKEN' }), 'GITHUB_PERSONAL_ACCESS_TOKEN');
});
