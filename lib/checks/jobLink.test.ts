// Job links: JobPosting JSON-LD and page-text extraction, the login-walled sites that are never fetched, the link
// tickets that keep the model from choosing an address, the input card's link rules, and the URL blocking on the
// job-link path. No request leaves the machine.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readLinkInput } from '../linkInput.ts';
import { issueTicket, TICKET_TTL_MS, verifyTicket } from '../net/linkTicket.ts';
import { companyFromAtsUrl, companyFromTitle, isLoginWalled, jobText, parseJobPage, readJobLink } from './jobLink.ts';

const PAGE = 'https://jobs.example-board.com/acme/123';

const jsonLdPage = (posting: unknown) => `<!doctype html><html><head><title>Job</title>
<script type="application/ld+json">${JSON.stringify(posting)}</script></head>
<body><h1>Job</h1><a href="/acme/123/apply">Apply now</a><a href="https://acme.com/about">About</a></body></html>`;

test('JobPosting JSON-LD gives title, company, pay, location, description, contacts and apply links', () => {
  const { source, job } = parseJobPage(jsonLdPage({
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Data Analyst',
    hiringOrganization: { '@type': 'Organization', name: 'Acme Corp', sameAs: 'https://acme.com' },
    jobLocation: { '@type': 'Place', address: { addressLocality: 'Austin', addressRegion: 'TX', addressCountry: 'US' } },
    baseSalary: { '@type': 'MonetaryAmount', currency: 'USD', value: { minValue: 90000, maxValue: 110000, unitText: 'YEAR' } },
    employmentType: ['FULL_TIME'],
    datePosted: '2026-12-01',
    description: '<p>Analyse data &amp; build reports.</p><p>Questions: <b>jobs@acme.com</b> or WhatsApp https://wa.me/15550100</p>',
    url: 'https://jobs.example-board.com/acme/123',
  }), PAGE);
  assert.equal(source, 'json-ld');
  assert.equal(job.title, 'Senior Data Analyst');
  assert.equal(job.company, 'Acme Corp');
  assert.equal(job.companyUrl, 'https://acme.com/');
  assert.equal(job.location, 'Austin, TX, US');
  assert.equal(job.pay, 'USD 90000–110000 per year');
  assert.equal(job.employmentType, 'FULL_TIME');
  assert.match(job.description, /Analyse data & build reports\./);
  assert.doesNotMatch(job.description, /<p>/);
  assert.deepEqual(job.contacts.emails, ['jobs@acme.com']);
  assert.deepEqual(job.contacts.messaging, ['https://wa.me/15550100']);
  assert.ok(job.applyLinks.includes('https://jobs.example-board.com/acme/123/apply'));
  assert.ok(!job.applyLinks.includes('https://acme.com/about'));
});

test('a JobPosting inside @graph, with a plain salary, is found', () => {
  const { source, job } = parseJobPage(jsonLdPage({
    '@context': 'https://schema.org',
    '@graph': [{ '@type': 'WebPage', name: 'x' }, { '@type': ['JobPosting'], title: 'Driver', hiringOrganization: 'Northwind', baseSalary: '$25 an hour' }],
  }), PAGE);
  assert.equal(source, 'json-ld');
  assert.equal(job.title, 'Driver');
  assert.equal(job.company, 'Northwind');
  assert.equal(job.pay, '$25 an hour');
});

test('a broken JSON-LD block falls back to the page text', () => {
  const html = `<html><head><title>Warehouse Associate - Contoso</title><meta property="og:site_name" content="Contoso Careers">
<script type="application/ld+json">{ not json</script></head><body><nav>Menu</nav><main><h1>Warehouse Associate</h1>
<p>Earn $500 per day packing boxes from home. Contact hr.contoso@gmail.com.</p></main></body></html>`;
  const { source, job } = parseJobPage(html, PAGE);
  assert.equal(source, 'page-text');
  assert.equal(job.title, 'Warehouse Associate - Contoso');
  assert.equal(job.company, 'Contoso Careers');
  assert.match(job.description, /packing boxes/);
  assert.doesNotMatch(job.description, /Menu/, 'navigation is left out');
  assert.equal(job.pay, '$500 per day');
  assert.deepEqual(job.contacts.emails, ['hr.contoso@gmail.com']);
});

test('without JobPosting data, the company comes from the title, then the site name, then the ATS address', () => {
  assert.equal(companyFromTitle('Job Application for Senior Backend Engineer at GitLab'), 'GitLab');
  assert.equal(companyFromTitle('Data Analyst at Acme Corp | Careers'), 'Acme Corp');
  assert.equal(companyFromTitle('Warehouse Associate - Contoso'), null);
  assert.equal(companyFromAtsUrl('https://job-boards.greenhouse.io/gitlab/jobs/1'), 'Gitlab');
  assert.equal(companyFromAtsUrl('https://jobs.lever.co/fernhill-robotics/abc'), 'Fernhill Robotics');
  assert.equal(companyFromAtsUrl('https://acme.bamboohr.com/careers/12'), 'Acme');
  assert.equal(companyFromAtsUrl('https://boards.greenhouse.io/embed/job_app?for=x'), null);
  assert.equal(companyFromAtsUrl('https://example.com/acme/jobs'), null);
  const html = '<html><head><title>Job Application for Senior Backend Engineer at GitLab</title></head><body>'
    + `<main><h1>Senior Backend Engineer</h1><p>${'Build the platform. '.repeat(20)}</p></main></body></html>`;
  const { source, job } = parseJobPage(html, 'https://job-boards.greenhouse.io/gitlab/jobs/8952874002');
  assert.equal(source, 'page-text');
  assert.equal(job.title, 'Senior Backend Engineer');
  assert.equal(job.company, 'GitLab');
});

test('the job text feeds the message rules', () => {
  const { job } = parseJobPage(jsonLdPage({
    '@type': 'JobPosting', title: 'Assistant', hiringOrganization: { name: 'Acme' },
    description: 'Pay a $90 registration fee and send your bank account details. Contact us on Telegram.',
  }), PAGE);
  const text = jobText(job);
  assert.match(text, /registration fee/);
  assert.match(text, /Company: Acme/);
});

test('sites that need a login are recognised and never fetched', async () => {
  for (const url of ['https://www.linkedin.com/jobs/view/123', 'https://linkedin.com/jobs/view/1', 'https://m.facebook.com/jobs/1',
    'https://www.glassdoor.com/job-listing/x']) {
    assert.equal(isLoginWalled(url), true, url);
    const result = await readJobLink(url);
    assert.equal(result.status, 'needs_paste', url);
  }
  assert.equal(isLoginWalled('https://boards.greenhouse.io/acme/jobs/1'), false);
  assert.equal(isLoginWalled('https://notlinkedin.com/jobs'), false);
});

test('the job link path refuses private, local and non-https addresses', async () => {
  for (const url of ['https://127.0.0.1/job', 'https://169.254.169.254/latest/meta-data/', 'https://[::1]/job',
    'https://localhost/job', 'https://10.0.0.5/careers', 'https://[::ffff:192.168.1.1]/']) {
    const result = await readJobLink(url);
    assert.equal(result.status, 'unknown', url);
    assert.match(result.status === 'unknown' ? result.reason : '', /cannot be read/);
  }
});

test('a ticket opens exactly the link it was issued for', () => {
  const { url, ticket } = issueTicket('https://jobs.example.com/openings/42#apply');
  assert.equal(url, 'https://jobs.example.com/openings/42', 'the fragment is dropped');
  assert.ok(ticket.length < 40, 'short enough for the question guard');
  assert.deepEqual(verifyTicket(url, ticket), { ok: true, url });
  assert.equal(verifyTicket('https://jobs.example.com/openings/42#x', ticket).ok, true, 'fragments do not matter');
  assert.equal(verifyTicket('https://jobs.example.com/openings/43', ticket).ok, false, 'another path');
  assert.equal(verifyTicket('https://attacker.example/openings/42', ticket).ok, false, 'another host');
  assert.equal(verifyTicket('https://jobs.example.com/openings/42?leak=secret', ticket).ok, false, 'an added query');
});

test('a forged, mangled or expired ticket is refused', () => {
  const { url, ticket } = issueTicket('https://jobs.example.com/a');
  const [expiry, signature] = ticket.split('.');
  const flipped = `${expiry}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert.equal(verifyTicket(url, flipped).ok, false);
  assert.equal(verifyTicket(url, '').ok, false);
  assert.equal(verifyTicket(url, 'zzzzzzzz.short').ok, false);
  // A later expiry the model writes itself does not match the signature.
  const later = `${(Number.parseInt(expiry, 36) + 1).toString(36)}.${signature}`;
  assert.equal(verifyTicket(url, later).ok, false);
  const old = issueTicket('https://jobs.example.com/a', Date.now() - TICKET_TTL_MS - 1_000);
  const expired = verifyTicket(old.url, old.ticket);
  assert.equal(expired.ok, false);
  assert.match(expired.ok ? '' : expired.reason, /expired/);
});

test('no ticket is issued or accepted for a blocked address', () => {
  assert.throws(() => issueTicket('http://jobs.example.com/'));
  assert.throws(() => issueTicket('https://127.0.0.1/'));
  assert.throws(() => issueTicket('https://localhost:3000/'));
  assert.equal(verifyTicket('https://192.168.0.1/', 'abc.def').ok, false);
});

test('the input card adds https, refuses http and sends LinkedIn users to paste', () => {
  assert.deepEqual(readLinkInput('jobs.example.com/openings/1'), { url: 'https://jobs.example.com/openings/1' });
  assert.ok('error' in readLinkInput(''));
  assert.match((readLinkInput('http://jobs.example.com') as { error: string }).error, /Only https/);
  assert.match((readLinkInput('https://www.linkedin.com/jobs/view/1') as { error: string }).error, /LinkedIn.*paste/);
  assert.ok('error' in readLinkInput('not a url at all'));
});
