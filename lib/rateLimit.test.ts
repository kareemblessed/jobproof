// The visitor's address on Cloud Run: the entry Google's front end appended to X-Forwarded-For, never one
// the visitor wrote.

import assert from 'node:assert/strict';
import test from 'node:test';
import { createRateLimit, forwardedClient, requestVisitor } from './rateLimit.mjs';

const headers = (values: Record<string, string>) => new Headers(values);
const CLOUD_RUN = { K_SERVICE: 'jobproof' };

test('on Cloud Run the rightmost X-Forwarded-For entry is the visitor', () => {
  assert.equal(requestVisitor(headers({ 'x-forwarded-for': '203.0.113.9' }), CLOUD_RUN), '203.0.113.9');
  assert.equal(requestVisitor(headers({ 'x-forwarded-for': '2001:db8::1' }), CLOUD_RUN), '2001:db8::1');
});

test('addresses the visitor writes into X-Forwarded-For or X-Real-IP are ignored on Cloud Run', () => {
  const spoofed = headers({ 'x-forwarded-for': '1.1.1.1, 8.8.8.8, 203.0.113.9', 'x-real-ip': '9.9.9.9' });
  assert.equal(requestVisitor(spoofed, CLOUD_RUN), '203.0.113.9');
  // One visitor inventing a new address on every request is still one visitor.
  const limit = createRateLimit({ limit: 3 });
  const results = [1, 2, 3, 4].map((n) => limit(requestVisitor(headers({ 'x-forwarded-for': `10.0.0.${n}, 203.0.113.9` }), CLOUD_RUN)).ok);
  assert.deepEqual(results, [true, true, true, false]);
});

test('a missing or malformed entry is "unknown", never a header the visitor controls', () => {
  assert.equal(requestVisitor(headers({}), CLOUD_RUN), 'unknown');
  assert.equal(requestVisitor(headers({ 'x-forwarded-for': '1.2.3.4, not-an-ip' }), CLOUD_RUN), 'unknown');
  assert.equal(forwardedClient(headers({ 'x-forwarded-for': ' , ' })), 'unknown');
});

test('extra trusted proxies and other hosts can be configured', () => {
  const chain = headers({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9, 35.191.0.1', 'cf-connecting-ip': '198.51.100.7' });
  assert.equal(requestVisitor(chain, { ...CLOUD_RUN, TRUSTED_PROXY_HOPS: '2' }), '203.0.113.9');
  assert.equal(requestVisitor(chain, { ...CLOUD_RUN, TRUSTED_PROXY_HOPS: 'lots' }), '35.191.0.1', 'a bad value falls back to 1');
  assert.equal(requestVisitor(chain, { CLIENT_IP_HEADER: 'CF-Connecting-IP' }), '198.51.100.7');
  assert.equal(requestVisitor(headers({ 'x-real-ip': '192.0.2.4' }), {}), '192.0.2.4', 'development and tests read X-Real-IP');
});
