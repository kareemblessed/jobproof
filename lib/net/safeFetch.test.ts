// URL blocking: the address rules, every private and local IP range in IPv4 and IPv6, redirects that lead to a
// blocked address, and DNS answers that point at internal addresses, including one that changes between two lookups
// (DNS rebinding). No request leaves the machine.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { LookupAddress } from 'node:dns';
import { isBlockedIp } from './ipBlock.ts';
import { BlockedRequestError, makeSafeLookup, nextHop, resolvePublic, safeFetch, validateUrl } from './safeFetch.ts';

const blocked = (fn: () => unknown) => assert.throws(fn, BlockedRequestError);

test('only https on port 443 with no credentials passes', () => {
  assert.equal(validateUrl('https://example.com/careers').hostname, 'example.com');
  assert.equal(validateUrl('https://example.com:443/').hostname, 'example.com');
  blocked(() => validateUrl('http://example.com/'));
  blocked(() => validateUrl('ftp://example.com/'));
  blocked(() => validateUrl('file:///etc/passwd'));
  blocked(() => validateUrl('javascript:alert(1)'));
  blocked(() => validateUrl('https://example.com:8443/'));
  blocked(() => validateUrl('https://user:pass@example.com/'));
  blocked(() => validateUrl('not a url'));
});

test('local host names are refused', () => {
  for (const host of ['localhost', 'app.localhost', 'printer.local', 'db.internal', 'intranet', 'router.lan', 'x.test']) {
    blocked(() => validateUrl(`https://${host}/`));
  }
});

test('IP literals in private, local and reserved ranges are refused, in every spelling', () => {
  for (const host of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '255.255.255.255', '[::1]', '[::]', '[fc00::1]', '[fd12:3456::1]', '[fe80::1]',
    '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:169.254.169.254]', '[64:ff9b::a9fe:a9fe]', '[2002:7f00:1::]',
    // The URL parser turns these into 127.0.0.1 and 10.0.0.1 before the check.
    '2130706433', '0x7f.0.0.1', '0177.0.0.1', '127.1', '012.0.0.1']) {
    blocked(() => validateUrl(`https://${host}/`));
  }
});

test('public addresses pass', () => {
  for (const address of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '192.169.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888']) {
    assert.equal(isBlockedIp(address), false, address);
  }
  assert.equal(validateUrl('https://8.8.8.8/').hostname, '8.8.8.8');
});

test('anything that is not an IP counts as blocked', () => {
  assert.equal(isBlockedIp('example.com'), true);
  assert.equal(isBlockedIp(''), true);
  assert.equal(isBlockedIp('1.2.3'), true);
});

test('a redirect to http, a private IP or a local name is refused', () => {
  const from = new URL('https://example.com/start');
  assert.equal(nextHop('/next', from).toString(), 'https://example.com/next');
  assert.equal(nextHop('https://other.example.org/', from).hostname, 'other.example.org');
  blocked(() => nextHop('http://example.com/', from));
  blocked(() => nextHop('https://127.0.0.1/', from));
  blocked(() => nextHop('https://169.254.169.254/latest/meta-data/', from));
  blocked(() => nextHop('https://[::1]/', from));
  blocked(() => nextHop('https://localhost/', from));
  blocked(() => nextHop('//10.0.0.1/', from));
  blocked(() => nextHop('https://user@example.com/', from));
});

const fixed = (...addresses: string[]) => async (): Promise<LookupAddress[]> => addresses
  .map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

test('a host that resolves to any private address is refused', async () => {
  await assert.rejects(resolvePublic('evil.example', fixed('127.0.0.1')), BlockedRequestError);
  await assert.rejects(resolvePublic('evil.example', fixed('93.184.216.34', '10.0.0.5')), BlockedRequestError);
  await assert.rejects(resolvePublic('evil.example', fixed('::ffff:192.168.0.1')), BlockedRequestError);
  await assert.rejects(resolvePublic('evil.example', fixed()), BlockedRequestError);
  assert.equal((await resolvePublic('good.example', fixed('93.184.216.34')))[0].address, '93.184.216.34');
});

test('the connection\'s own lookup refuses a rebinding answer', async () => {
  // The first answer is public, the second internal: the check runs on the answer the connection uses.
  let calls = 0;
  const rebinding = async (): Promise<LookupAddress[]> => {
    calls += 1;
    return [{ address: calls === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
  };
  const lookup = makeSafeLookup(rebinding);
  const run = () => new Promise<string>((resolve, reject) => {
    lookup('rebind.example', {}, (error, address) => (error ? reject(error) : resolve(String(address))));
  });
  assert.equal(await run(), '93.184.216.34');
  await assert.rejects(run(), /private or local/);
});

test('the lookup honours the address family and the all option', async () => {
  const lookup = makeSafeLookup(fixed('93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'));
  const all = await new Promise<unknown>((resolve, reject) => {
    lookup('dual.example', { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses)));
  });
  assert.equal((all as LookupAddress[]).length, 2);
  const six = await new Promise<string>((resolve, reject) => {
    lookup('dual.example', { family: 6 }, (error, address) => (error ? reject(error) : resolve(String(address))));
  });
  assert.match(six, /^2606:/);
});

test('safeFetch refuses blocked addresses before any connection', async () => {
  await assert.rejects(safeFetch('http://example.com/'), BlockedRequestError);
  await assert.rejects(safeFetch('https://127.0.0.1/'), BlockedRequestError);
  await assert.rejects(safeFetch('https://localhost/'), BlockedRequestError);
  await assert.rejects(safeFetch('https://[::ffff:10.0.0.1]/'), BlockedRequestError);
});
