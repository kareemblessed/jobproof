// score_report: the server's own investigation and verdict. It takes the pasted message and, as hints, the names the
// model read in it. It runs every check again itself (the message rules, the domain records, the lookalike comparison,
// the web searches) and adds the fixed weights of what it found. The model sends no finding, no flag and no score:
// a hint can only start a search, and a sender address counts only when the message itself contains it.

import { getDomain, getHostname } from 'tldts';
import { verifyTicket } from '../net/linkTicket.ts';
import type { Finding, RedFlag, Verdict } from '../types.ts';
import { jobText, readJobLink as realReadJobLink } from './jobLink.ts';
import type { JobDetails, JobLinkResult } from './jobLink.ts';
import { checkDomain as realCheckDomain } from './domain.ts';
import type { DomainReport } from './domain.ts';
import { claimOutdatesDomain, findAgeClaims } from './claims.ts';
import { buildLinkedinLinks, findCompanyPage } from './linkedin.ts';
import type { LinkedinLink } from './linkedin.ts';
import { compareDomains, findLookalikes } from './lookalike.ts';
import { analyzeMessage, FREE_EMAIL_DOMAINS, LINK_SHORTENERS } from './message.ts';
import type { Extracted } from './message.ts';
import { hasSearchKey, JOB_BOARDS, pickOfficialDomain, searchPageUrl, searchWeb as realSearchWeb } from './search.ts';
import type { SearchInput, SearchResult } from './search.ts';
import { CAUTION_AT, CRITICAL_FLAGS, HIGH_RISK_AT, MAX_SCORE, SIX_MONTHS_DAYS, WEIGHTS } from './weights.ts';
import type { FlagId } from './weights.ts';

export const MAX_DOMAINS_CHECKED = 3;

export interface ReportInput {
  message: string;
  company?: string;
  role?: string;
  recruiterName?: string;
  senderAddress?: string;
  // The visitor's job link and the ticket the page got for it (see lib/net/linkTicket.ts).
  jobLink?: { url: string; ticket: string };
}

export interface ReportJob extends JobDetails {
  url: string;
  source: 'json-ld' | 'page-text';
}

export interface Report {
  verdict: Verdict;
  score: number;
  scoreMax: number;
  redFlags: RedFlag[];
  facts: Finding[];
  unknowns: Finding[];
  extracted: Extracted & { company: string | null; role: string | null; recruiterName: string | null; sender: string | null };
  officialDomain: string | null;
  job: ReportJob | null;
  linkedin: LinkedinLink[];
  // One line on why the verdict is what it is.
  reason: string;
  // At most 3 things the visitor should do now.
  nextSteps: string[];
  // Places the visitor can check themselves: the company site, the listing, LinkedIn, searches.
  verify: VerifyLink[];
  checkedAt: string;
  method: string;
  disclaimer: string;
}

export interface VerifyLink {
  label: string;
  about: string;
  url: string;
}

// A domain's registration, kept to compare with the company's claims of age.
interface DomainAge {
  ageDays: number;
  date: string;
}

export interface ReportDeps {
  checkDomain: (domain: string) => Promise<DomainReport>;
  searchWeb: (input: SearchInput) => Promise<SearchResult>;
  searchEnabled: () => boolean;
  readJobLink: (url: string) => Promise<JobLinkResult>;
  now: () => Date;
}

const defaultDeps: ReportDeps = {
  checkDomain: realCheckDomain,
  searchWeb: realSearchWeb,
  searchEnabled: hasSearchKey,
  readJobLink: realReadJobLink,
  now: () => new Date(),
};

// The verdict from the score and the critical flags. Pure, so the tests pin every threshold.
export function computeVerdict(score: number, criticalCount: number): Verdict {
  if (score >= HIGH_RISK_AT || criticalCount >= 2) {
    return 'High risk';
  }
  if (score >= CAUTION_AT || criticalCount >= 1) {
    return 'Caution';
  }
  return 'No major warnings found';
}

// Each kind of flag counts once, at its fixed weight, and the sum stops at 100.
export function computeScore(flags: Array<{ id: string }>): { score: number; counted: Set<FlagId>; criticalCount: number } {
  const counted = new Set<FlagId>();
  for (const flag of flags) {
    if (flag.id in WEIGHTS) {
      counted.add(flag.id as FlagId);
    }
  }
  let sum = 0;
  for (const id of counted) {
    sum += WEIGHTS[id];
  }
  const criticalCount = [...counted].filter((id) => CRITICAL_FLAGS.has(id)).length;
  return { score: Math.min(MAX_SCORE, sum), counted, criticalCount };
}

const redFlag = (id: FlagId, title: string, detail: string, source: RedFlag['source']): RedFlag => ({
  id, title, detail, points: WEIGHTS[id], critical: CRITICAL_FLAGS.has(id), source,
});

const fact = (id: string, title: string, detail: string, source: Finding['source']): Finding => ({ id, title, detail, source });

function cleanHint(value: string | undefined, max: number): string | null {
  const clean = (value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return clean.length >= 2 ? clean : null;
}

function domainFindings(report: DomainReport, isEmailDomain: boolean, flags: RedFlag[], facts: Finding[], unknowns: Finding[],
  ages: Map<string, DomainAge>, role = '') {
  const { domain } = report;
  if (report.exists.status === 'ok' && !report.exists.value) {
    flags.push(redFlag('domain_not_found', `${domain} does not exist`,
      `DNS has no record of ${domain}. A real company's address would resolve.`, { label: 'Google Public DNS', url: report.exists.source }));
    return;
  }
  if (report.registered.status === 'ok') {
    const { ageDays, date } = report.registered.value;
    ages.set(domain, { ageDays, date });
    const source = { label: 'RDAP registry record', url: report.registered.source };
    if (ageDays < 30) {
      flags.push(redFlag('domain_age_under_30_days', `${role}${domain} was registered ${ageDays} days ago`,
        `Registered on ${date}. Scam domains are often only days or weeks old.`, source));
    } else if (ageDays < SIX_MONTHS_DAYS) {
      flags.push(redFlag('domain_age_under_180_days', `${role}${domain} is less than 6 months old`,
        `Registered on ${date}. A new domain is a warning sign for an established company.`, source));
    } else if (ageDays < 365) {
      flags.push(redFlag('domain_age_under_1_year', `${role}${domain} is less than a year old`, `Registered on ${date}.`, source));
    } else {
      facts.push(fact(`age:${domain}`, `${domain} was registered on ${date}`,
        `About ${Math.floor(ageDays / 365)} year(s) old. An old domain alone does not make a message genuine.`, source));
    }
  } else {
    unknowns.push(fact(`age:${domain}`, `Registration date of ${domain} is unknown`, report.registered.reason,
      { label: 'RDAP registry record', url: report.registered.source }));
  }
  if (!isEmailDomain) {
    return;
  }
  const dns = (check: typeof report.mx, present: string, missingId: FlagId, missingTitle: string, missingDetail: string, name: string) => {
    if (check.status === 'unknown') {
      unknowns.push(fact(`${name}:${domain}`, `${name} record of ${domain} is unknown`, check.reason, { label: 'Google Public DNS', url: check.source }));
    } else if (check.value) {
      facts.push(fact(`${name}:${domain}`, present, 'Found in public DNS.', { label: 'Google Public DNS', url: check.source }));
    } else {
      flags.push(redFlag(missingId, missingTitle, missingDetail, { label: 'Google Public DNS', url: check.source }));
    }
  };
  dns(report.mx, `${domain} can receive email (MX record)`, 'no_mx', `${domain} cannot receive email`,
    `${domain} has no MX record, so replies to this address would go nowhere.`, 'MX');
  dns(report.spf, `${domain} publishes an SPF record`, 'no_spf', `${domain} has no SPF record`,
    'SPF tells mail servers who may send for a domain. Most companies publish one.', 'SPF');
  if (report.dmarc.status === 'unknown') {
    unknowns.push(fact(`DMARC:${domain}`, `DMARC record of ${domain} is unknown`, report.dmarc.reason, { label: 'Google Public DNS', url: report.dmarc.source }));
  } else if (report.dmarc.value) {
    facts.push(fact(`DMARC:${domain}`, `${domain} publishes a DMARC policy (p=${report.dmarc.value.policy ?? 'none'})`,
      'DMARC makes it harder for others to send mail as this domain.', { label: 'Google Public DNS', url: report.dmarc.source }));
  } else {
    flags.push(redFlag('no_dmarc', `${domain} has no DMARC record`,
      'Without DMARC, anyone can more easily send mail that claims to come from this domain.', { label: 'Google Public DNS', url: report.dmarc.source }));
  }
}

function dedupe<T extends { id: string }>(items: T[]): T[] {
  // Facts and unknowns about the same thing appear once.
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

// Every flag stays in the report, but each kind adds its points once: a repeat of a kind, such as a second new
// domain, shows +0. The same flag found twice (same kind and title) appears once.
export function countOnce(flags: RedFlag[]): RedFlag[] {
  const kinds = new Set<string>();
  const seen = new Set<string>();
  const result: RedFlag[] = [];
  for (const flag of flags) {
    const key = `${flag.id}\u0000${flag.title}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (kinds.has(flag.id)) {
      result.push({ ...flag, points: 0, detail: `${flag.detail} (This kind of flag counts once in the score.)` });
    } else {
      kinds.add(flag.id);
      result.push(flag);
    }
  }
  return result;
}

// The message's emails, links and pay, with the job page's own: its contacts, its apply links and the page itself.
function mergeExtracted(message: Extracted, fromJob: Extracted | undefined, job: ReportJob | null): Extracted {
  if (!fromJob || !job) {
    return message;
  }
  const pageDomain = getDomain(getHostname(job.url) ?? '') ?? '';
  const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const linkDomains = union(message.linkDomains, [...(pageDomain ? [pageDomain] : []), ...fromJob.linkDomains]);
  return {
    emails: union(message.emails, fromJob.emails),
    links: union(message.links, fromJob.links),
    emailDomains: union(message.emailDomains, fromJob.emailDomains),
    linkDomains,
    domains: union(union(message.emailDomains, fromJob.emailDomains), linkDomains),
    payMentions: union(message.payMentions, job.pay ? [job.pay] : fromJob.payMentions).slice(0, 5),
  };
}

const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

export async function buildReport(input: ReportInput, deps: ReportDeps = defaultDeps): Promise<Report> {
  const message = input.message;
  const lower = message.toLowerCase();
  // A sender address the message does not contain is ignored: the score rests on the pasted text alone.
  const senderHint = cleanHint(input.senderAddress, 254)?.toLowerCase() ?? null;
  const sender = senderHint && lower.includes(senderHint) ? senderHint : null;
  // The job page of the visitor's link, read by the server itself and only with the ticket that signs that link.
  let job: ReportJob | null = null;
  let jobAnalysis: ReturnType<typeof analyzeMessage> | null = null;
  const jobFindings: { facts: Finding[]; unknowns: Finding[] } = { facts: [], unknowns: [] };
  if (input.jobLink) {
    const check = verifyTicket(input.jobLink.url, input.jobLink.ticket);
    if (!check.ok) {
      jobFindings.unknowns.push(fact('job-link', 'The job link was not read',
        `It was not verified as the link you submitted (${check.reason}). Submit it again from the input card, or paste the job text.`,
        { label: 'The link you submitted' }));
    } else {
      const read = await deps.readJobLink(check.url).catch(() => null);
      if (read?.status === 'ok') {
        job = { url: read.finalUrl, source: read.source, ...read.job };
        jobAnalysis = analyzeMessage(jobText(read.job), undefined, { label: 'The job page', url: read.finalUrl });
        const onBoard = JOB_BOARDS.includes(read.domain);
        jobFindings.facts.push(fact('job-page', `The job page lists ${read.job.title ? `"${read.job.title}"` : 'a job'}${read.job.company ? ` at ${read.job.company}` : ''}`,
          `${read.source === 'json-ld' ? 'Read from the page\'s structured job data (JobPosting).' : 'Read from the page text.'}`
          + (onBoard ? ` The page is on ${read.domain}, a hiring platform. Anyone can post there, so check that the company's account is genuine.` : ''),
          { label: 'The job page', url: read.finalUrl }));
      } else {
        jobFindings.unknowns.push(fact('job-link', 'The job page could not be read',
          `${read?.reason ?? 'The lookup failed.'} Copy the job text from the page and paste it instead.`,
          { label: 'The link you submitted', url: check.url }));
      }
    }
  }

  // Names the model read are hints; the job page's own data fills in what it did not give.
  const company = cleanHint(input.company, 100) ?? cleanHint(job?.company ?? undefined, 100);
  const role = cleanHint(input.role, 100) ?? cleanHint(job?.title ?? undefined, 100);
  const recruiterName = cleanHint(input.recruiterName, 80);

  const messageAnalysis = analyzeMessage(message);
  const flags: RedFlag[] = [...messageAnalysis.flags, ...(jobAnalysis?.flags ?? [])];
  const facts: Finding[] = [...jobFindings.facts];
  const unknowns: Finding[] = [...jobFindings.unknowns];
  const extracted = mergeExtracted(messageAnalysis.extracted, jobAnalysis?.extracted, job);
  const ages = new Map<string, DomainAge>();

  // The domains worth a registry and DNS check: the sender's first, then the links', without the free email services,
  // the link shorteners and the job boards, whose records say nothing about this message.
  const senderDomain = sender ? sender.split('@')[1] : null;
  const ordered = [...new Set([
    ...(senderDomain ? extracted.emailDomains.filter((domain) => senderDomain.endsWith(domain)) : []),
    ...extracted.emailDomains,
    ...extracted.linkDomains,
  ])];
  const checkable = ordered.filter((domain) => !FREE_EMAIL_DOMAINS.has(domain) && !LINK_SHORTENERS.has(domain)
    && !JOB_BOARDS.includes(domain));
  const toCheck = checkable.slice(0, MAX_DOMAINS_CHECKED);
  for (const skipped of checkable.slice(MAX_DOMAINS_CHECKED)) {
    unknowns.push(fact(`skipped:${skipped}`, `${skipped} was not checked`,
      `Only the first ${MAX_DOMAINS_CHECKED} domains of a message are checked.`, { label: 'RDAP registry record', url: `https://rdap.org/domain/${skipped}` }));
  }

  const searching = Boolean(company) && deps.searchEnabled();
  const search = (kind: SearchInput['kind']) => (searching && company
    ? deps.searchWeb({ kind, company, role: role ?? undefined }).catch(() => null)
    : Promise.resolve(null));
  const [domainReports, companySearch, scamSearch] = await Promise.all([
    Promise.all(toCheck.map((domain) => deps.checkDomain(domain).catch(() => null))),
    search('company'),
    search('scam_reports'),
  ]);

  domainReports.forEach((report, index) => {
    const domain = toCheck[index];
    if (!report) {
      unknowns.push(fact(`domain:${domain}`, `Records of ${domain} are unknown`, 'The lookup failed.',
        { label: 'RDAP registry record', url: `https://rdap.org/domain/${domain}` }));
      return;
    }
    domainFindings(report, extracted.emailDomains.includes(domain), flags, facts, unknowns, ages);
  });

  // The company's own website, as the server's search found it. A domain the model or the message names never
  // counts as official, since a scam message names its own domain.
  const officialHit = companySearch?.status === 'ok' && company ? pickOfficialDomain(company, companySearch.hits) : null;
  const officialDomain = officialHit?.domain ?? null;
  // The company's home page is the evidence, not whichever deep page the search ranked first.
  const officialHome = officialHit ? new URL(officialHit.url).origin + '/' : undefined;
  if (officialHit) {
    facts.push(fact('official', `${possessive(company ?? 'The company')} website appears to be ${officialDomain}`,
      'The top web result for the company name that is not a job board or directory.', { label: 'Company website (found by web search)', url: officialHome }));
    // The company's own domain is checked like the message's: a company website a few months old is a warning sign
    // the message's domains would not show.
    if (officialDomain && !toCheck.includes(officialDomain)) {
      const report = await deps.checkDomain(officialDomain).catch(() => null);
      if (report) {
        domainFindings(report, false, flags, facts, unknowns, ages, 'The company website ');
      } else {
        unknowns.push(fact(`domain:${officialDomain}`, `Records of ${officialDomain} are unknown`, 'The lookup failed.',
          { label: 'RDAP registry record', url: `https://rdap.org/domain/${officialDomain}` }));
      }
    }
  } else if (company) {
    unknowns.push(fact('official', `${possessive(company)} official website is unknown`,
      searching ? 'The web search found no clear company website.' : 'Web search is not configured on this server.',
      { label: 'Search it yourself', url: searchPageUrl(`"${company}" official website`) }));
  } else {
    unknowns.push(fact('company', 'The company name is unknown',
      'No company name was found in the message, so the company could not be looked up.', { label: 'Your pasted message' }));
  }

  // Lookalikes: every domain of the message, against the official domain and the well-known brands.
  for (const domain of ordered) {
    if (officialDomain && domain === officialDomain) {
      facts.push(fact(`match:${domain}`, `${domain} matches ${possessive(company ?? 'the company')} website`,
        'The address in the message uses the same domain as the company website the search found. Sender names can still be faked.',
        { label: 'Company website (found by web search)', url: officialHome }));
      continue;
    }
    const [lookalike] = findLookalikes(domain, officialDomain);
    if (lookalike) {
      const id: FlagId = lookalike.technique === 'different_tld' ? 'different_tld' : 'lookalike_domain';
      const title = id === 'different_tld' ? `${domain} uses another ending than ${lookalike.official}` : `${domain} imitates ${lookalike.official}`;
      flags.push(redFlag(id, title, lookalike.explanation, {
        label: lookalike.official === officialDomain ? 'Company website found by search' : 'Well-known brand domain',
        url: lookalike.official === officialDomain && officialHome ? officialHome : `https://${lookalike.official}`,
      }));
    }
  }

  // A sender domain dressed up as a domain the same message links to, as when a message links the real company site
  // and writes from a look-alike. Needs no search, so it works for any company.
  for (const emailDomain of extracted.emailDomains) {
    for (const linkDomain of extracted.linkDomains) {
      if (emailDomain === linkDomain || FREE_EMAIL_DOMAINS.has(emailDomain) || LINK_SHORTENERS.has(linkDomain)) {
        continue;
      }
      const comparison = compareDomains(emailDomain, linkDomain);
      if (comparison.lookalike) {
        const id: FlagId = comparison.technique === 'different_tld' ? 'different_tld' : 'lookalike_domain';
        flags.push(redFlag(id, `The sender's domain ${emailDomain} imitates ${linkDomain}`,
          `${comparison.explanation} The message links to ${linkDomain} but the email address uses ${emailDomain}.`,
          { label: 'Your pasted message', quote: `${emailDomain} vs ${linkDomain}`, url: 'https://consumer.ftc.gov/articles/how-recognize-and-avoid-phishing-scams' }));
      }
    }
  }

  // Claims of age against the domains: "founded in 2009" from an address registered last spring.
  const now = deps.now();
  const claimTexts: Array<{ text: string; source: RedFlag['source'] }> = [
    { text: message, source: { label: 'Your pasted message' } },
    ...(job ? [{ text: jobText(job), source: { label: 'The job page', url: job.url } }] : []),
    ...(officialHit ? [{ text: `${officialHit.title} ${officialHit.snippet ?? ''}`, source: { label: 'Company website (found by web search)', url: officialHit.url } }] : []),
  ];
  const claims = claimTexts.flatMap(({ text, source }) => findAgeClaims(text, now).map((claim) => ({ ...claim, source })))
    .sort((a, b) => a.year - b.year);
  for (const [domain, age] of ages) {
    const claim = claims.find((item) => claimOutdatesDomain(item, age.ageDays, now));
    if (claim) {
      flags.push(redFlag('claims_older_than_domain', `Claims to date from ${claim.year}, but ${domain} was registered on ${age.date}`,
        'A company that old usually has an older domain. A rebrand can explain it, so ask, and check the company\'s own website.',
        { ...claim.source, quote: claim.quote }));
    }
  }

  // The same job on an official board or the company's own site.
  const jobSearch = searching && company
    ? await deps.searchWeb({ kind: 'job_posting', company, role: role ?? undefined, companyDomain: officialDomain ?? undefined }).catch(() => null)
    : null;
  const jobQuery = `"${company ?? ''}" ${role ? `"${role}"` : ''} job`;
  let listing: SearchResult['hits'][number] | null = null;
  if (jobSearch?.status === 'ok') {
    const roleWords = (role ?? '').toLowerCase().split(/\W+/).filter((word) => word.length > 2);
    // A listing names the company and at least two thirds of the role's words, so a result that shares one word,
    // such as "remote", is no listing.
    const companyWords = (company ?? '').toLowerCase().split(/\W+/).filter((word) => word.length > 2
      && !['inc', 'llc', 'ltd', 'the', 'and', 'corp', 'company'].includes(word));
    const matchesRole = (hit: SearchResult['hits'][number]) => {
      const text = `${hit.title} ${hit.snippet ?? ''}`.toLowerCase();
      const roleHits = roleWords.filter((word) => text.includes(word)).length;
      return companyWords.every((word) => text.includes(word))
        && (roleWords.length === 0 || roleHits >= Math.ceil(roleWords.length * (2 / 3)));
    };
    // A job board first; a page of the company's own site counts only when its path is a careers or jobs page.
    const onBoard = jobSearch.hits.find((hit) => JOB_BOARDS.includes(hit.domain) && matchesRole(hit));
    const onSite = jobSearch.hits.find((hit) => hit.domain === officialDomain && matchesRole(hit)
      && /\/(?:careers?|jobs?|openings|positions|vacancies)(?:\/|$)/i.test(new URL(hit.url).pathname));
    listing = onBoard ?? onSite ?? null;
    if (listing) {
      facts.push(fact('listing', `A listing matching this company and role appears on ${listing.domain}`,
        `"${listing.title}". Open it and apply there rather than through the message.`, { label: 'Job board result', url: listing.url }));
    } else {
      unknowns.push(fact('listing', 'No matching listing found on major job boards',
        'Not every real job is listed, but most are on the company site or a major board.', { label: 'Search it yourself', url: jobSearch.source }));
    }
  } else if (company) {
    unknowns.push(fact('listing', 'Whether this job is listed publicly is unknown',
      searching ? 'The job board search failed.' : 'Web search is not configured on this server.',
      { label: 'Search it yourself', url: searchPageUrl(jobQuery) }));
  }

  if (scamSearch?.status === 'ok' && company) {
    const companyWords = company.toLowerCase().split(/\W+/).filter((word) => word.length > 2);
    const report = scamSearch.hits.find((hit) => {
      const text = `${hit.title} ${hit.snippet ?? ''}`.toLowerCase();
      return /\b(?:scam|fraud|fake|phishing)\b/.test(text) && companyWords.every((word) => text.includes(word));
    });
    if (report) {
      flags.push(redFlag('scam_reports', `Scam reports mention "${company}"`,
        'Scammers often borrow real company names, so this says the name is being used in scams, not that the company is behind them.',
        { label: 'Web search result', url: report.url }));
    }
  } else if (company) {
    unknowns.push(fact('scam_reports', 'Scam reports are unknown', searching ? 'The search failed.' : 'Web search is not configured on this server.',
      { label: 'Search it yourself', url: searchPageUrl(`"${company}" job scam`) }));
  }

  // Every flag is shown, but each kind counts once: a repeat of a kind shows +0. The heaviest come first.
  const redFlags = countOnce(flags).sort((a, b) => Number(b.critical) - Number(a.critical) || b.points - a.points);
  const { score, criticalCount } = computeScore(redFlags);
  const verdict = computeVerdict(score, criticalCount);
  const companyPage = company
    ? findCompanyPage(company, [...(companySearch?.hits ?? []), ...(jobSearch?.hits ?? [])])
    : null;
  const linkedin = buildLinkedinLinks({ company: company ?? undefined, role: role ?? undefined, recruiterName: recruiterName ?? undefined, companyPage });
  const factList = dedupe(facts);
  const unknownList = dedupe(unknowns);
  return {
    verdict,
    score,
    scoreMax: MAX_SCORE,
    redFlags,
    facts: factList,
    unknowns: unknownList,
    extracted: { ...extracted, company, role, recruiterName, sender },
    officialDomain,
    job,
    linkedin,
    reason: reasonLine(verdict, redFlags, factList.length, unknownList.length),
    nextSteps: nextSteps({ verdict, flags: redFlags, company, officialDomain, listingFound: Boolean(listing) }),
    verify: verifyLinks({ verdict, company, officialHome: officialHome ?? null, listing, linkedin, unknowns: unknownList }),
    checkedAt: deps.now().toISOString(),
    method: 'Score = sum of fixed weights of the red flags found by this server\'s own checks, capped at 100. '
      + `High risk at ${HIGH_RISK_AT}+ or 2 critical flags; Caution at ${CAUTION_AT}+ or 1 critical flag.`,
    disclaimer: 'Automated checks of public records and the message text. They cannot prove that a job is real. '
      + 'Verify through the company\'s own website before you share personal details or money.',
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// One line on the verdict: the heaviest red flag and how many more there are, or what the checks found instead.
export function reasonLine(verdict: Verdict, flags: RedFlag[], factCount: number, unknownCount: number): string {
  const scored = [...flags].sort((a, b) => Number(b.critical) - Number(a.critical) || b.points - a.points);
  const [top] = scored;
  if (!top) {
    return `No red flags in the checks that ran: ${plural(factCount, 'fact')} confirmed, ${unknownCount} unknown.`;
  }
  const more = scored.length > 1 ? `, and ${plural(scored.length - 1, 'more minor flag')}` : '';
  if (verdict === 'No major warnings found') {
    return `No major warnings. Minor flag: ${top.title}${more}.`;
  }
  return scored.length > 1 ? `${top.title}, and ${plural(scored.length - 1, 'more red flag')}.` : `${top.title}.`;
}

const STEPS: Array<{ when: FlagId[]; text: (context: { company: string | null; officialDomain: string | null }) => string }> = [
  { when: ['upfront_fee', 'payment_method'], text: () => 'Don\'t pay anything: no fees, equipment, checks or gift cards. Real employers don\'t charge you.' },
  { when: ['id_request', 'bank_request'], text: () => 'Don\'t send ID documents or bank details before a verified written offer.' },
  {
    when: ['lookalike_domain', 'different_tld', 'domain_not_found', 'domain_age_under_30_days', 'domain_age_under_180_days', 'free_email', 'claims_older_than_domain'],
    text: ({ company, officialDomain }) => (officialDomain
      ? `Contact ${company ?? 'the company'} only through ${officialDomain}, typed in yourself, not through the message's addresses.`
      : `Find ${company ? possessive(company) : 'the company\'s'} own website yourself and contact them there, not through the message's addresses.`),
  },
  { when: ['messaging_move'], text: () => 'Keep the conversation on company email. Don\'t move to Telegram, WhatsApp or Signal.' },
  { when: ['link_shortener'], text: () => 'Don\'t open the shortened link. Find the job on the company\'s careers page instead.' },
];

// Up to 3 things to do now, the most serious first.
export function nextSteps({ verdict, flags, company, officialDomain, listingFound }: {
  verdict: Verdict; flags: RedFlag[]; company: string | null; officialDomain: string | null; listingFound: boolean;
}): string[] {
  const ids = new Set(flags.map((flag) => flag.id));
  const steps = STEPS.filter((step) => step.when.some((id) => ids.has(id))).map((step) => step.text({ company, officialDomain }));
  if (!listingFound) {
    steps.push(`Look for this role on ${company ? `${possessive(company)}` : 'the company\'s'} own careers page before you apply.`);
  }
  if (steps.length === 0) {
    steps.push('Apply through the company\'s own careers page or a known job board, not through links in the message.');
  }
  const top = steps.slice(0, 3);
  if (verdict === 'High risk') {
    top.splice(Math.min(top.length, 2), 1, 'Stop replying, and report it at reportfraud.ftc.gov.');
  }
  return top;
}

// The places to check by hand: the company's site and listing the search found, LinkedIn, and the searches behind
// every unknown. Only https links.
function verifyLinks({ verdict, company, officialHome, listing, linkedin, unknowns }: {
  verdict: Verdict; company: string | null; officialHome: string | null; listing: SearchResult['hits'][number] | null;
  linkedin: LinkedinLink[]; unknowns: Finding[];
}): VerifyLink[] {
  const links: VerifyLink[] = [];
  if (officialHome) {
    links.push({ label: `${company ? possessive(company) : 'The company\'s'} website`, about: 'Found by web search. Type the address in yourself.', url: officialHome });
  }
  if (listing) {
    links.push({ label: `Listing on ${listing.domain}`, about: listing.title, url: listing.url });
  }
  links.push(...linkedin.map(({ label, about, url }) => ({ label, about, url })));
  for (const unknown of unknowns) {
    if (unknown.source.label === 'Search it yourself' && unknown.source.url) {
      links.push({ label: 'Search the web', about: unknown.title, url: unknown.source.url });
    }
  }
  if (verdict === 'High risk') {
    links.push({ label: 'Report a job scam', about: 'The FTC takes reports of fake job offers.', url: 'https://reportfraud.ftc.gov/' });
  }
  const seen = new Set<string>();
  return links.filter((link) => link.url.startsWith('https://') && !seen.has(link.url) && (seen.add(link.url), true));
}
