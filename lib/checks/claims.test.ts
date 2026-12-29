// Claims of a company's age, and when one outdates its domain.

import assert from 'node:assert/strict';
import test from 'node:test';
import { claimOutdatesDomain, findAgeClaims } from './claims.ts';

const NOW = new Date('2026-12-29T12:00:00Z');

test('founding years and years in business are claims', () => {
  const years = (text: string) => findAgeClaims(text, NOW).map((claim) => claim.year);
  assert.deepEqual(years('Northwind was founded in 2009 and is growing.'), [2009]);
  assert.deepEqual(years('Established 1998. Trusted since 2001.'), [1998, 2001]);
  assert.deepEqual(years('With over 15 years in business, we know logistics.'), [2011]);
  assert.deepEqual(years('We have been serving clients for more than 20 years.'), [2006]);
  assert.deepEqual(years('Est. 1987'), [1987]);
});

test('what a job asks of the candidate, and other numbers, are no claims', () => {
  const none = (text: string) => assert.deepEqual(findAgeClaims(text, NOW), [], text);
  none('5+ years of experience in Python required.');
  none('You will have 3 years of experience with SQL.');
  none('Pay is $2009 per week, call 555-2009.');
  none('Founded in 2031.');
  none('We have been hiring for 1 year.');
});

test('a claim outdates a young domain only, by at least 2 years', () => {
  const claim = { year: 2009, quote: 'founded in 2009' };
  assert.equal(claimOutdatesDomain(claim, 40, NOW), true, 'a domain from 2026 and a company from 2009');
  assert.equal(claimOutdatesDomain(claim, 2 * 365, NOW), true);
  assert.equal(claimOutdatesDomain(claim, 4 * 365, NOW), false, 'old domains are never compared');
  assert.equal(claimOutdatesDomain({ year: 2025, quote: 'founded in 2025' }, 300, NOW), false, 'a one-year gap is normal');
});
