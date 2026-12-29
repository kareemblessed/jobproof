// LinkedIn links the visitor opens in their own browser, signed in as themselves. The server never fetches LinkedIn,
// never scrapes it and never guesses an address: a company page is linked only when the server's own web search
// returned that page and its name matches the company. Everything else is a LinkedIn search link.

import { getDomain, getHostname } from 'tldts';

export interface LinkedinLink {
  // "Search LinkedIn", or "<Company> on LinkedIn" for a company page the search found.
  label: string;
  // What the link shows, such as `Companies named "Acme"`.
  about: string;
  url: string;
  kind: 'company_page' | 'search';
}

export interface LinkedinInput {
  company?: string;
  role?: string;
  recruiterName?: string;
  // A company page from findCompanyPage, never one the model gives.
  companyPage?: string | null;
}

const SEARCH_BASE = 'https://www.linkedin.com';
const params = (keywords: string) => new URLSearchParams({ keywords }).toString();
const SUFFIXES = /\b(?:inc|llc|ltd|limited|corp|corporation|co|company|plc|gmbh|group|the)\b\.?/g;
const squash = (value: string) => value.toLowerCase().replace(SUFFIXES, '').replace(/[^a-z0-9]/g, '');
// LinkedIn company slugs: letters, digits, hyphens and underscores.
const SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/i;

// The company's LinkedIn page among search results, as a clean https://www.linkedin.com/company/<slug>/ address, or
// null. The result must be on linkedin.com, its path must be /company/<slug>, and the page name in its title (the part
// before " | LinkedIn") must be the company's name.
export function findCompanyPage(company: string, hits: Array<{ title: string; url: string }>): string | null {
  const wanted = squash(company);
  if (wanted.length < 2) {
    return null;
  }
  for (const hit of hits) {
    let url: URL;
    try {
      url = new URL(hit.url);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || getDomain(getHostname(hit.url) ?? '') !== 'linkedin.com') {
      continue;
    }
    const [section, slug] = url.pathname.split('/').filter(Boolean);
    if (section !== 'company' || !slug || !SLUG.test(slug)) {
      continue;
    }
    const pageName = hit.title.split(/\s+[|\-–—:]\s+/)[0] ?? '';
    if (squash(pageName) === wanted) {
      return `${SEARCH_BASE}/company/${slug.toLowerCase()}/`;
    }
  }
  return null;
}

export function buildLinkedinLinks({ company, role, recruiterName, companyPage }: LinkedinInput): LinkedinLink[] {
  const links: LinkedinLink[] = [];
  const search = (about: string, path: string, keywords: string): LinkedinLink => ({
    label: 'Search LinkedIn', about, url: `${SEARCH_BASE}${path}?${params(keywords)}`, kind: 'search',
  });
  if (company) {
    const page = companyPage && /^https:\/\/www\.linkedin\.com\/company\/[a-z0-9_-]+\/$/.test(companyPage) ? companyPage : null;
    links.push(page
      ? { label: `${company} on LinkedIn`, about: 'Company page found by web search', url: page, kind: 'company_page' }
      : search(`Companies named "${company}"`, '/search/results/companies/', company));
    links.push(search(role ? `"${role}" jobs at ${company}` : `Jobs at ${company}`, '/jobs/search/', role ? `${role} ${company}` : company));
  }
  if (recruiterName) {
    // People search with the company, so the visitor sees whether this person works there, nothing more.
    links.push(search(company ? `Is ${recruiterName} at ${company}?` : `People named ${recruiterName}`,
      '/search/results/people/', company ? `${recruiterName} ${company}` : recruiterName));
  }
  return links;
}
