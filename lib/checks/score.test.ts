// The score and the verdict: the fixed weights, the thresholds, the critical flags, and buildReport with stand-in
// lookups so it runs with no network. It also checks that the report never trusts what the model sends.

import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLES } from '../samples.ts';
import type { DomainReport } from './domain.ts';
import { buildReport, computeScore, computeVerdict, countOnce } from './score.ts';
import type { ReportDeps } from './score.ts';
import type { SearchInput, SearchResult } from './search.ts';
import { CAUTION_AT, HIGH_RISK_AT, WEIGHTS } from './weights.ts';

const ACME_HIT = { title: 'Acme Corp - Official Site', url: 'https://acme.com/', domain: 'acme.com', snippet: 'Acme makes widgets.' };

const NOW = new Date('2026-12-29T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().slice(0, 10);

function domainReport(domain: string, { ageDays = 4000, exists = true, mx = true, spf = true, dmarc = true } = {}): DomainReport {
  const source = `https://dns.google/query?name=${domain}`;
  return {
    domain,
    registered: { status: 'ok', value: { date: daysAgo(ageDays), ageDays }, source: `https://rdap.org/domain/${domain}` },
    exists: { status: 'ok', value: exists, source },
    mx: { status: 'ok', value: mx, source },
    spf: { status: 'ok', value: spf, source },
    dmarc: { status: 'ok', value: dmarc ? { policy: 'reject' } : null, source },
  };
}

function deps(overrides: Partial<ReportDeps> & { domains?: Record<string, DomainReport>; hits?: Partial<Record<SearchInput['kind'], SearchResult['hits']>> } = {}): ReportDeps {
  const { domains = {}, hits = {}, ...rest } = overrides;
  return {
    checkDomain: async (domain) => domains[domain] ?? domainReport(domain),
    searchWeb: async (input) => ({
      kind: input.kind, status: 'ok', query: 'q', hits: hits[input.kind] ?? [], source: 'https://duckduckgo.com/?q=q', note: '',
    }),
    searchEnabled: () => true,
    readJobLink: async (url) => ({ status: 'needs_paste', url, reason: 'not stubbed', note: '' }),
    now: () => NOW,
    ...rest,
  };
}

test('the verdict follows the thresholds and the critical flags', () => {
  assert.equal(computeVerdict(0, 0), 'No major warnings found');
  assert.equal(computeVerdict(CAUTION_AT - 1, 0), 'No major warnings found');
  assert.equal(computeVerdict(CAUTION_AT, 0), 'Caution');
  assert.equal(computeVerdict(HIGH_RISK_AT - 1, 0), 'Caution');
  assert.equal(computeVerdict(HIGH_RISK_AT, 0), 'High risk');
  assert.equal(computeVerdict(10, 1), 'Caution', 'one critical flag is at least Caution');
  assert.equal(computeVerdict(10, 2), 'High risk', 'two critical flags are High risk');
});

test('each kind of flag counts once, unknown ids count nothing, and the score stops at 100', () => {
  assert.equal(computeScore([{ id: 'urgency' }, { id: 'urgency' }]).score, WEIGHTS.urgency);
  assert.equal(computeScore([{ id: 'made_up_by_model' }]).score, 0);
  const all = Object.keys(WEIGHTS).map((id) => ({ id }));
  assert.equal(computeScore(all).score, 100);
});

test('a repeated kind stays visible at +0', () => {
  const flag = (title: string) => ({ id: 'no_dmarc', title, detail: 'd', points: 5, critical: false, source: { label: 's' } });
  const result = countOnce([flag('a.com has no DMARC'), flag('b.com has no DMARC'), flag('a.com has no DMARC')]);
  assert.deepEqual(result.map((item) => item.points), [5, 0]);
});

test('the obvious scam sample is High risk from the message alone', async () => {
  const report = await buildReport({ message: SAMPLES[0].text, company: 'Northwind Parcel Co' }, deps());
  assert.equal(report.verdict, 'High risk');
  assert.equal(report.score, 100);
  for (const flag of report.redFlags) {
    assert.ok(flag.source.url?.startsWith('https://'), `${flag.id} has a source link`);
    assert.equal(flag.points, WEIGHTS[flag.id as keyof typeof WEIGHTS]);
  }
});

test('the lookalike sample is flagged from the message itself, with no search', async () => {
  const report = await buildReport({ message: SAMPLES[1].text, company: 'Brightwave Analytics' }, deps({ searchEnabled: () => false }));
  const ids = report.redFlags.map((flag) => flag.id);
  assert.ok(ids.includes('lookalike_domain'));
  assert.ok(ids.includes('link_shortener'));
  assert.notEqual(report.verdict, 'No major warnings found');
});

test('the normal sample has no major warnings, and the failed searches are unknowns', async () => {
  const report = await buildReport({ message: SAMPLES[2].text, company: 'Fernhill Robotics', role: 'Senior Firmware Engineer' },
    deps({ searchEnabled: () => false }));
  assert.equal(report.verdict, 'No major warnings found');
  assert.equal(report.score, 0);
  assert.ok(report.unknowns.some((item) => item.id === 'official'));
  assert.ok(report.unknowns.some((item) => item.id === 'listing'));
});

test('a young domain without mail records adds its fixed weights', async () => {
  const message = 'Hello, I am the recruiter at Acme. Write to me at jobs@acme-hiring-team.com for the role.';
  const report = await buildReport({ message }, deps({
    domains: { 'acme-hiring-team.com': domainReport('acme-hiring-team.com', { ageDays: 12, mx: false, spf: false, dmarc: false }) },
    searchEnabled: () => false,
  }));
  const ids = new Set(report.redFlags.map((flag) => flag.id));
  assert.deepEqual([...ids].sort(), ['domain_age_under_30_days', 'no_dmarc', 'no_mx', 'no_spf']);
  assert.equal(report.score, WEIGHTS.domain_age_under_30_days + WEIGHTS.no_mx + WEIGHTS.no_spf + WEIGHTS.no_dmarc);
  assert.equal(report.verdict, 'Caution');
});

test('a failed domain lookup is an unknown, never a pass or a flag', async () => {
  const message = 'Apply through https://jobs.example-corp.com/apply today.';
  const report = await buildReport({ message }, deps({
    checkDomain: async () => { throw new Error('network down'); },
    searchEnabled: () => false,
  }));
  assert.equal(report.redFlags.filter((flag) => flag.id.startsWith('domain') || flag.id.startsWith('no_')).length, 0);
  assert.ok(report.unknowns.some((item) => item.title.includes('example-corp.com')));
  assert.equal(report.facts.length, 0);
});

test('the official domain comes from the server\'s search, and a lookalike sender is flagged against it', async () => {
  const message = 'Hi, this is Mia from Contoso. Please reply to mia@contoso-careers.com to continue.';
  const report = await buildReport({ message, company: 'Contoso' }, deps({
    hits: {
      company: [
        { title: 'Contoso Careers Portal', url: 'https://contoso-careers.com/', domain: 'contoso-careers.com' },
        { title: 'Contoso - Official Site', url: 'https://www.contoso.com/', domain: 'contoso.com' },
      ],
    },
  }));
  assert.equal(report.officialDomain, 'contoso.com', 'the exact name wins over a lookalike ranked first');
  const flag = report.redFlags.find((item) => item.id === 'lookalike_domain');
  assert.ok(flag, 'the sender imitates the official domain');
  assert.equal(flag.source.url, 'https://www.contoso.com/');
});

test('a sender address the message does not contain is ignored', async () => {
  const report = await buildReport({ message: SAMPLES[2].text, senderAddress: 'boss@totally-real-company.com' },
    deps({ searchEnabled: () => false }));
  assert.equal(report.extracted.sender, null);
  assert.ok(!report.extracted.domains.includes('totally-real-company.com'));
});

test('scam reports add their weight only when they name the company', async () => {
  const report = await buildReport({ message: SAMPLES[2].text, company: 'Fernhill Robotics' }, deps({
    hits: {
      scam_reports: [
        { title: 'Generic job scam tips', url: 'https://news.example.org/a', domain: 'example.org', snippet: 'scam advice' },
        { title: 'Fernhill Robotics recruiter scam warning', url: 'https://forum.example.net/b', domain: 'example.net', snippet: 'fake recruiters' },
      ],
    },
  }));
  const flag = report.redFlags.find((item) => item.id === 'scam_reports');
  assert.equal(flag?.source.url, 'https://forum.example.net/b');
  assert.equal(report.score, WEIGHTS.scam_reports);
});

test('a listing on a job board is a confirmed fact with its link', async () => {
  const report = await buildReport({ message: SAMPLES[2].text, company: 'Fernhill Robotics', role: 'Senior Firmware Engineer' }, deps({
    hits: {
      job_posting: [{ title: 'Senior Firmware Engineer - Fernhill Robotics', url: 'https://boards.greenhouse.io/fernhill/jobs/1', domain: 'greenhouse.io', snippet: '' }],
    },
  }));
  const listing = report.facts.find((item) => item.id === 'listing');
  assert.equal(listing?.source.url, 'https://boards.greenhouse.io/fernhill/jobs/1');
});

test('a company page that is not a careers page is no listing, and a board listing wins over it', async () => {
  const message = 'Hi, I recruit for Contoso. Reply to me at jo@contoso.com about the Backend Engineer role.';
  const company = [{ title: 'Contoso', url: 'https://contoso.com/some/deep/page', domain: 'contoso.com' }];
  const handbook = { title: 'Backend Engineer job description', url: 'https://contoso.com/handbook/backend-engineer', domain: 'contoso.com', snippet: '' };
  const onlyHandbook = await buildReport({ message, company: 'Contoso', role: 'Backend Engineer' },
    deps({ hits: { company, job_posting: [handbook] } }));
  assert.equal(onlyHandbook.facts.find((item) => item.id === 'listing'), undefined);
  assert.ok(onlyHandbook.unknowns.some((item) => item.id === 'listing'));
  assert.equal(onlyHandbook.facts.find((item) => item.id === 'official')?.source.url, 'https://contoso.com/', 'the home page is cited');
  const board = { title: 'Backend Engineer at Contoso', url: 'https://jobs.lever.co/contoso/1', domain: 'lever.co', snippet: '' };
  const withBoard = await buildReport({ message, company: 'Contoso', role: 'Backend Engineer' },
    deps({ hits: { company, job_posting: [handbook, board] } }));
  assert.equal(withBoard.facts.find((item) => item.id === 'listing')?.source.url, 'https://jobs.lever.co/contoso/1');
});

test('a result that shares one word with the role, or skips the company, is no listing', async () => {
  const report = await buildReport({ message: SAMPLES[0].text, company: 'Northwind Parcel Co', role: 'Remote Data Entry Clerk' }, deps({
    hits: {
      company: [{ title: 'North Wind Group - Home', url: 'https://north-wind.com/', domain: 'north-wind.com' }],
      job_posting: [
        { title: 'Remote jobs at Acme', url: 'https://www.linkedin.com/jobs/1', domain: 'linkedin.com', snippet: 'remote work' },
        { title: 'Data Entry Clerk', url: 'https://www.indeed.com/2', domain: 'indeed.com', snippet: 'entry level data clerk' },
      ],
    },
  }));
  assert.equal(report.officialDomain, null, 'a company sharing one word is not the official site');
  assert.equal(report.facts.find((item) => item.id === 'listing'), undefined);
});

test('a partial domain name counts as the official site when the title gives the full name', async () => {
  const report = await buildReport({ message: SAMPLES[2].text, company: 'Fernhill Robotics Inc' }, deps({
    hits: { company: [{ title: 'Fernhill Robotics | Home', url: 'https://www.fernhill.com/', domain: 'fernhill.com' }] },
  }));
  assert.equal(report.officialDomain, 'fernhill.com');
});

test('no report text calls anything safe', async () => {
  for (const sample of SAMPLES) {
    const report = await buildReport({ message: sample.text, company: 'Acme' }, deps());
    const visible = [report.verdict, report.method, report.disclaimer,
      ...[...report.redFlags, ...report.facts, ...report.unknowns].flatMap((item) => [item.title, item.detail])].join(' ');
    assert.doesNotMatch(visible, /\bsafe\b/i, sample.id);
  }
});

test('a domain under 6 months old adds points, at every age below 6 months', async () => {
  for (const ageDays of [1, 29, 30, 120, 182]) {
    const report = await buildReport({ message: 'Write to jobs@acme-careers.com about the role.' },
      deps({ searchEnabled: () => false, domains: { 'acme-careers.com': domainReport('acme-careers.com', { ageDays }) } }));
    const age = report.redFlags.find((flag) => flag.id.startsWith('domain_age_'));
    assert.ok(age && age.points >= WEIGHTS.domain_age_under_180_days, `${ageDays} days adds at least ${WEIGHTS.domain_age_under_180_days}`);
  }
});

test('the company website the search found is age-checked too', async () => {
  const report = await buildReport({ message: 'Hello from Acme Corp, we have a role for you.', company: 'Acme Corp' }, deps({
    hits: { company: [ACME_HIT] },
    domains: { 'acme.com': domainReport('acme.com', { ageDays: 60 }) },
  }));
  const flag = report.redFlags.find((item) => item.id === 'domain_age_under_180_days');
  assert.ok(flag, 'a 2-month-old company website is a red flag');
  assert.match(flag.title, /The company website acme\.com/);
  assert.ok(report.score >= WEIGHTS.domain_age_under_180_days);
});

test('a company that claims to be older than its domain is a red flag, with the claim quoted', async () => {
  const message = 'Acme Corp has been in business since 2005. Reply to hr@acme-jobs.net to start.';
  const report = await buildReport({ message, company: 'Acme Corp' }, deps({
    searchEnabled: () => false,
    domains: { 'acme-jobs.net': domainReport('acme-jobs.net', { ageDays: 200 }) },
  }));
  const flag = report.redFlags.find((item) => item.id === 'claims_older_than_domain');
  assert.ok(flag);
  assert.match(flag.title, /2005.*acme-jobs\.net/);
  assert.equal(flag.source.quote, 'in business since 2005');
  assert.equal(flag.points, WEIGHTS.claims_older_than_domain);
  // An old domain is never compared with a claim.
  const old = await buildReport({ message, company: 'Acme Corp' }, deps({ searchEnabled: () => false }));
  assert.ok(!old.redFlags.some((item) => item.id === 'claims_older_than_domain'));
});

test('the report leads with a reason, at most 3 next steps and links to verify', async () => {
  const scam = await buildReport({ message: SAMPLES[0].text, company: 'Northwind Parcel Co' }, deps());
  assert.match(scam.reason, /more red flags?\.$/);
  assert.ok(scam.nextSteps.length > 0 && scam.nextSteps.length <= 3);
  assert.ok(scam.nextSteps.some((step) => /pay/i.test(step)));
  assert.ok(scam.nextSteps.some((step) => /reportfraud\.ftc\.gov/.test(step)));
  assert.ok(scam.verify.every((link) => link.url.startsWith('https://')));
  assert.ok(scam.verify.some((link) => link.label === 'Search LinkedIn'));

  const normal = await buildReport({ message: 'Hello from Acme Corp, we have a role for you.', company: 'Acme Corp' }, deps({
    hits: {
      company: [ACME_HIT, { title: 'Acme Corp | LinkedIn', url: 'https://www.linkedin.com/company/acme-corp/', domain: 'linkedin.com', snippet: '' }],
    },
  }));
  assert.equal(normal.verdict, 'No major warnings found');
  assert.match(normal.reason, /^No red flags/);
  assert.ok(normal.nextSteps.length >= 1 && normal.nextSteps.length <= 3);
  assert.equal(normal.linkedin[0].url, 'https://www.linkedin.com/company/acme-corp/');
  assert.equal(normal.verify[0].url, 'https://acme.com/');
  assert.ok(normal.verify.some((link) => link.url === 'https://www.linkedin.com/company/acme-corp/'));
});
