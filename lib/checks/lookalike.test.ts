// The lookalike comparison: every trick it should catch, and ordinary domains it must leave alone.

import assert from 'node:assert/strict';
import test from 'node:test';
import { domainToASCII } from 'node:url';
import { compareDomains, findLookalikes, levenshtein, skeleton } from './lookalike.ts';

const technique = (candidate: string, official: string) => compareDomains(candidate, official).technique;

test('the same registrable domain is the same, subdomains included', () => {
  assert.equal(technique('careers.acme.com', 'acme.com'), 'same');
  assert.equal(technique('ACME.COM.', 'acme.com'), 'same');
  assert.equal(compareDomains('jobs.acme.co.uk', 'acme.co.uk').lookalike, false);
});

test('look-alike characters are caught', () => {
  assert.equal(technique('rnicrosoft.com', 'microsoft.com'), 'homoglyph');
  assert.equal(technique('g00gle.com', 'google.com'), 'homoglyph');
  assert.equal(technique('paypa1.com', 'paypal.com'), 'homoglyph');
  // Cyrillic а in place of the Latin a, as a browser would show the punycode name.
  assert.equal(technique(domainToASCII('\u0430mazon.com'), 'amazon.com'), 'homoglyph');
  assert.equal(technique('brightwave-analytics.com', 'brightwaveanalytics.com'), 'homoglyph');
});

test('typos of one or two letters are caught', () => {
  assert.equal(technique('amazom.com', 'amazon.com'), 'typo');
  assert.equal(technique('deloite.com', 'deloitte.com'), 'typo');
  assert.equal(technique('salesforec.com', 'salesforce.com'), 'typo');
});

test('the brand with words added is caught', () => {
  assert.equal(technique('amazon-careers.com', 'amazon.com'), 'added_words');
  assert.equal(technique('hr-deloitte.net', 'deloitte.com'), 'added_words');
  assert.equal(technique('careersacme.com', 'acme.com'), 'added_words');
  assert.equal(technique('acmehr.com', 'acme.com'), 'added_words');
});

test('another ending of the same name is caught', () => {
  assert.equal(technique('acme.co', 'acme.com'), 'different_tld');
  assert.equal(technique('brightwave.io', 'brightwave.com'), 'different_tld');
});

test('the brand as a subdomain of another site is caught', () => {
  assert.equal(technique('amazon.com.jobs-offer.net', 'amazon.com'), 'subdomain_trick');
  assert.equal(technique('microsoft.hiring-portal.io', 'microsoft.com'), 'subdomain_trick');
});

test('unrelated domains are left alone', () => {
  assert.equal(technique('fernhillrobotics.com', 'amazon.com'), 'none');
  assert.equal(technique('example.org', 'google.com'), 'none');
  assert.equal(compareDomains('ab.com', 'ab.io').technique, 'none', 'names under 3 letters are not compared');
  assert.equal(compareDomains('x.com', 'ey.com').technique, 'none', 'names under 3 letters are not compared');
});

test('the brand list catches imitations of well-known employers', () => {
  assert.equal(findLookalikes('amazon-hiring.com')[0]?.official, 'amazon.com');
  assert.equal(findLookalikes('micros0ft.com')[0]?.official, 'microsoft.com');
  assert.deepEqual(findLookalikes('careers.google.com'), [], 'a real subdomain of a brand is not a lookalike');
});

test('the brand list does not flag common words close to short brands', () => {
  for (const domain of ['like.com', 'beta.com', 'metal.com', 'spell.com', 'chaise.com', 'metamask.io',
    'nikon.com', 'fedora.org', 'appleby.co.uk', 'ups-and-downs.com']) {
    assert.deepEqual(findLookalikes(domain).map((item) => item.official), [], domain);
  }
});

test('a different ending only counts against the company\'s own domain', () => {
  assert.deepEqual(findLookalikes('target.org'), [], 'target.org is not flagged against the brand list');
  assert.equal(findLookalikes('acme.net', 'acme.com')[0]?.technique, 'different_tld');
});

test('skeleton and levenshtein behave', () => {
  assert.equal(skeleton('rn-i'), 'ml');
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(levenshtein('same', 'same'), 0);
});
