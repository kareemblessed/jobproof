// LinkedIn links: well-formed https addresses on www.linkedin.com, search links labelled "Search LinkedIn", and a
// company page only when the server's own search returned it and its name matches. Never a profile address.

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLinkedinLinks, findCompanyPage } from './linkedin.ts';

const ALLOWED_PATHS = ['/search/results/companies/', '/search/results/people/', '/jobs/search/'];

function assertWellFormed(url: string) {
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:');
  assert.equal(parsed.hostname, 'www.linkedin.com');
  assert.equal(parsed.username + parsed.password + parsed.hash, '');
  assert.ok(!parsed.pathname.startsWith('/in/'), 'never a profile address');
  assert.ok(ALLOWED_PATHS.includes(parsed.pathname) || /^\/company\/[a-z0-9_-]+\/$/.test(parsed.pathname), parsed.pathname);
  if (ALLOWED_PATHS.includes(parsed.pathname)) {
    assert.deepEqual([...parsed.searchParams.keys()], ['keywords']);
    assert.ok(parsed.searchParams.get('keywords')!.length > 0);
  }
}

test('without a company page from search, every link is a well-formed "Search LinkedIn" link', () => {
  const links = buildLinkedinLinks({ company: 'Fernhill Robotics', role: 'Data Analyst', recruiterName: 'Priya Raman' });
  assert.equal(links.length, 3);
  for (const link of links) {
    assertWellFormed(link.url);
    assert.equal(link.label, 'Search LinkedIn');
    assert.equal(link.kind, 'search');
    assert.ok(link.about.length > 0);
  }
  assert.equal(new URL(links[0].url).searchParams.get('keywords'), 'Fernhill Robotics');
  assert.equal(new URL(links[1].url).searchParams.get('keywords'), 'Data Analyst Fernhill Robotics');
  assert.equal(new URL(links[2].url).searchParams.get('keywords'), 'Priya Raman Fernhill Robotics');
});

test('names with symbols, quotes and other scripts are encoded, not broken', () => {
  for (const company of ['AT&T', 'Müller & Söhne GmbH', 'O\'Reilly "Media"', 'Acme/../../in/x?y=1#z', '株式会社テスト']) {
    const links = buildLinkedinLinks({ company, role: 'Engineer #1', recruiterName: 'Zoë Ñ' });
    for (const link of links) {
      assertWellFormed(link.url);
    }
    assert.equal(new URL(links[0].url).searchParams.get('keywords'), company);
  }
});

test('a company page is used only when the search returned it and the name matches', () => {
  const hits = [
    { title: 'GitLab Docs', url: 'https://docs.gitlab.com/' },
    { title: 'GitLab | LinkedIn', url: 'https://www.linkedin.com/company/gitlab-com?trk=x#about' },
  ];
  assert.equal(findCompanyPage('GitLab', hits), 'https://www.linkedin.com/company/gitlab-com/');
  assert.equal(findCompanyPage('GitLab Inc.', hits), 'https://www.linkedin.com/company/gitlab-com/', 'legal suffixes are ignored');
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab - LinkedIn', url: 'https://uk.linkedin.com/company/gitlab-com' }]),
    'https://www.linkedin.com/company/gitlab-com/', 'a country subdomain becomes www');
  // The name must match, not just appear.
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab Fans Club | LinkedIn', url: 'https://www.linkedin.com/company/gitlab-fans/' }]), null);
  assert.equal(findCompanyPage('Acme', [{ title: 'GitLab | LinkedIn', url: 'https://www.linkedin.com/company/gitlab-com/' }]), null);
  // Only company pages on linkedin.com itself.
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab | LinkedIn', url: 'https://www.linkedin.com/in/gitlab' }]), null);
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab | LinkedIn', url: 'https://linkedin.com.evil.example/company/gitlab' }]), null);
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab | LinkedIn', url: 'http://www.linkedin.com/company/gitlab' }]), null);
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab | LinkedIn', url: 'https://www.linkedin.com/company/git%22lab/' }]), null);
  assert.equal(findCompanyPage('GitLab', [{ title: 'GitLab | LinkedIn', url: 'not a url' }]), null);
  assert.equal(findCompanyPage('GitLab', []), null);
});

test('with a matching company page, the first link is that page, and the rest stay searches', () => {
  const links = buildLinkedinLinks({ company: 'GitLab', role: 'Backend Engineer', companyPage: 'https://www.linkedin.com/company/gitlab-com/' });
  assert.deepEqual(links.map((link) => [link.label, link.kind]), [['GitLab on LinkedIn', 'company_page'], ['Search LinkedIn', 'search']]);
  links.forEach((link) => assertWellFormed(link.url));
  // A page that is not a clean company address is ignored.
  const guessed = buildLinkedinLinks({ company: 'GitLab', companyPage: 'https://www.linkedin.com/in/someone/' });
  assert.equal(guessed[0].label, 'Search LinkedIn');
});
