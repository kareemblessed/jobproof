// The card never says "No major warnings found" when another check in the same chat turn found a concern.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Report } from './checks/score.ts';
import { otherConcerns, withOtherConcerns } from './turnConcerns.ts';

function report(overrides: Partial<Report> = {}): Report {
  return {
    verdict: 'No major warnings found', score: 0, scoreMax: 100, redFlags: [], facts: [], unknowns: [],
    extracted: { emails: [], links: [], domains: [], emailDomains: [], linkDomains: [], payMentions: [], company: 'Acme', role: null, recruiterName: null, sender: null },
    officialDomain: null, job: null, linkedin: [], reason: 'No red flags in the checks that ran.', nextSteps: [], verify: [],
    checkedAt: '2026-12-29T12:00:00Z', method: 'm', disclaimer: 'd', ...overrides,
  };
}

const domainResult = (domain: string, ageDays: number, exists = true) => JSON.stringify({
  domain,
  registered: { status: 'ok', value: { ageDays, date: '2026-10-01' }, source: `https://rdap.org/domain/${domain}` },
  exists: { status: 'ok', value: exists, source: `https://dns.google/query?name=${domain}` },
});

test('a young domain the AI checked turns "No major warnings found" into Caution, as an unscored red flag', () => {
  const shown = withOtherConcerns(report(), [{ name: 'check_domain', result: domainResult('acme-hiring.com', 90) }]);
  assert.equal(shown.verdict, 'Caution');
  assert.equal(shown.score, 0, 'the score stays the server\'s');
  assert.equal(shown.redFlags.length, 1);
  assert.equal(shown.redFlags[0].points, 0);
  assert.match(shown.redFlags[0].title, /acme-hiring\.com is less than 6 months old/);
  assert.match(shown.redFlags[0].detail, /not part of the score/);
  assert.equal(shown.redFlags[0].source.url, 'https://rdap.org/domain/acme-hiring.com');
  assert.match(shown.reason, /another check found/);
});

test('lookalikes, missing domains and message flags from other checks count too', () => {
  const runs = [
    { name: 'compare_domains', result: JSON.stringify({ official: { candidate: 'acrne.com', official: 'acme.com', lookalike: true, explanation: 'rn for m' }, lookalikesOfKnownBrands: [] }) },
    { name: 'check_domain', result: domainResult('gone.example', 4000, false) },
    { name: 'analyze_message', result: JSON.stringify({ flags: [{ id: 'upfront_fee', title: 'Asks you to pay a fee', detail: 'd', source: { label: 'x', url: 'https://consumer.ftc.gov/' } }] }) },
  ];
  const titles = otherConcerns(report(), runs).map((flag) => flag.title);
  assert.deepEqual(titles, ['acrne.com looks like acme.com', 'gone.example does not exist', 'Asks you to pay a fee']);
});

test('nothing changes when the report already shows the concern, or the checks found none', () => {
  const covered = report({
    verdict: 'Caution', score: 15,
    redFlags: [{ id: 'domain_age_under_180_days', title: 'acme-hiring.com is less than 6 months old', detail: '', points: 15, critical: false, source: { label: 'RDAP' } }],
  });
  const runs = [{ name: 'check_domain', result: domainResult('acme-hiring.com', 90) }];
  assert.equal(withOtherConcerns(covered, runs), covered);
  const old = report();
  assert.equal(withOtherConcerns(old, [{ name: 'check_domain', result: domainResult('acme.com', 4000) }]), old);
  assert.equal(withOtherConcerns(old, [{ name: 'check_domain', result: 'Too many lookups' }, { name: 'search_web', result: null }]), old);
});

test('a High risk report keeps its verdict and its reason', () => {
  const high = report({ verdict: 'High risk', score: 80, reason: 'Asks for a fee.' });
  const shown = withOtherConcerns(high, [{ name: 'check_domain', result: domainResult('x-hiring.com', 10) }]);
  assert.equal(shown.verdict, 'High risk');
  assert.equal(shown.reason, 'Asks for a fee.');
  assert.equal(shown.redFlags.length, 1);
});
