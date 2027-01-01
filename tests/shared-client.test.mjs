import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { needsException, sharedClientProblems } from '../scripts/shared-client.mjs';

const read = file => JSON.parse(readFileSync(new URL(`../connections/${file}`, import.meta.url), 'utf8'));
const URL_ = 'https://mcp.tracker.example.com/mcp';
const entry = { id: 'tracker', url: URL_ };
const row = change => ({ url: URL_, issuer: 'https://auth.example.com', docs: 'https://docs.example.com/mcp', sign_in_run_by: 'The vendor, on its own host',
  reason: 'Its developer guide gives this address.', read_on: '2026-12-27', ...change });
const problems = (list, skip = {}) => sharedClientProblems({ list, skip }, [entry], '2026-12-28');

test('the record matches the catalog', () => {
  assert.deepEqual(sharedClientProblems(read('shared-client-review.json'), read('catalog.json').connections), []);
});

test('a record needs a known service, its catalog address and its evidence', () => {
  assert.deepEqual(problems({ tracker: row() }), []);
  for (const [why, list, skip] of [
    [/not in the catalog/, { other: row() }],
    [/the catalog has/, { tracker: row({ url: 'https://mcp.tracker.example.com/v2' }) }],
    [/gives no reason/, { tracker: row({ reason: ' ' }) }],
    [/has no reason/, { tracker: row({ reason: undefined }) }],
    [/no day it was read/, { tracker: row({ read_on: '2027-01-01' }) }],
    [/who runs its sign-in/, { tracker: row({ sign_in_run_by: '' }) }],
    [/on another domain$/, { tracker: row({ issuer: 'https://auth.elsewhere.com' }) }],
    [/nothing says why/, { tracker: row({ docs: 'https://docs.elsewhere.com/mcp' }) }],
    [/the server itself/, { tracker: row({ docs: 'https://mcp.tracker.example.com/' }) }],
    [/unknown field/, { tracker: row({ approved: true }) }],
    [/both listed and skipped/, { tracker: row() }, { tracker: { url: URL_, issuer: 'https://auth.example.com', reason: 'Nobody has looked.', read_on: '2026-12-27' } }],
    [/not in the catalog/, {}, { other: row() }],
  ]) assert.match(problems(list, skip).join('\n'), why);
});

test('only a service that takes documents, registers nobody and does not name itself needs it', () => {
  assert.equal(needsException({ route: 'document', issuer_in_response: false }), true);
  for (const way of [{ route: 'both', issuer_in_response: false }, { route: 'document', issuer_in_response: true }, { route: 'undeclared' }]) assert.equal(needsException(way), false);
});

test('the shared-client review rejects query and fragment issuer identifiers', () => {
  for (const suffix of ['?api_key=fixture', '#fixture', '?', '#']) {
    const errors = problems({ tracker: row({ issuer: 'https://auth.example.com' + suffix }) });
    assert.ok(errors.length > 0);
    assert.ok(!JSON.stringify(errors).includes('fixture'));
  }
});
