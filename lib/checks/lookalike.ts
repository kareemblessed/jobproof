// compare_domains: is a domain dressed up as another one? It catches the tricks scam senders use most:
// - letters swapped for look-alike characters (rn for m, 0 for o, Cyrillic а for Latin a);
// - a typo of one or two letters (micros0ft, amazom);
// - the brand with words added (amazon-careers.com, hr-deloitte.net);
// - the same name under another ending (acme.co for acme.com);
// - the brand as a subdomain of another site (amazon.com.jobs-offer.net).
// Pure functions, no network: the tests cover every case.

import { domainToUnicode } from 'node:url';
import { getDomain, getDomainWithoutSuffix, getSubdomain } from 'tldts';

// Well-known employers and job platforms, checked even when the official domain of the company is unknown.
export const KNOWN_BRANDS = [
  'google.com', 'amazon.com', 'microsoft.com', 'apple.com', 'meta.com', 'facebook.com', 'linkedin.com', 'indeed.com',
  'glassdoor.com', 'netflix.com', 'paypal.com', 'deloitte.com', 'pwc.com', 'ey.com', 'kpmg.com', 'accenture.com',
  'ibm.com', 'oracle.com', 'salesforce.com', 'adobe.com', 'walmart.com', 'target.com', 'fedex.com', 'ups.com',
  'dhl.com', 'uber.com', 'airbnb.com', 'spotify.com', 'tesla.com', 'nike.com', 'pfizer.com', 'jpmorganchase.com',
  'chase.com', 'wellsfargo.com', 'bankofamerica.com', 'citi.com', 'hsbc.com', 'unilever.com', 'shell.com',
  'nvidia.com', 'intel.com', 'cisco.com', 'samsung.com', 'sony.com', 'shopify.com', 'stripe.com', 'coinbase.com',
  'upwork.com', 'fiverr.com', 'ziprecruiter.com', 'monster.com', 'careerbuilder.com', 'randstad.com', 'adecco.com',
  'manpowergroup.com', 'roberthalf.com', 'kellyservices.com', 'costco.com', 'homedepot.com', 'starbucks.com',
];

// Characters of other scripts that look like Latin letters, and digit or symbol swaps.
const CONFUSABLES: Record<string, string> = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ј': 'j', 'ԁ': 'd', 'ѕ': 's',
  'ӏ': 'l', 'һ': 'h', 'к': 'k', 'м': 'm', 'т': 't', 'в': 'b', 'н': 'h', 'α': 'a', 'ο': 'o', 'ε': 'e', 'ρ': 'p',
  'ν': 'v', 'τ': 't', 'κ': 'k', 'ι': 'i', 'ɡ': 'g', 'ɑ': 'a', 'ı': 'i', 'ℓ': 'l', '0': 'o', '1': 'l', '3': 'e',
  '4': 'a', '5': 's', '7': 't', '8': 'b', '$': 's', '@': 'a', '!': 'i', '|': 'l',
};

// The skeleton of a label: accents stripped, look-alikes mapped, rn read as m and vv as w, hyphens dropped.
export function skeleton(label: string): string {
  const base = label.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const mapped = [...base].map((char) => CONFUSABLES[char] ?? char).join('');
  return mapped.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/[-_.]/g, '').replace(/i/g, 'l');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

export type Technique = 'same' | 'homoglyph' | 'typo' | 'added_words' | 'different_tld' | 'subdomain_trick' | 'none';

export interface Comparison {
  candidate: string;
  official: string;
  technique: Technique;
  lookalike: boolean;
  explanation: string;
}

// Words scam domains add to a brand name.
const BAIT_WORDS = /^(?:careers?|jobs?|hr|hiring|recruit(?:ing|ment|er)?|talent|team|work|apply|offer|staff(?:ing)?|onboard(?:ing)?|hq|official|global|usa|us|uk|group|inc|corp|llc|online|remote|portal|mail|support|services?)$/;

function decoded(host: string): string {
  return domainToUnicode(host.toLowerCase().replace(/\.$/, '')) || host.toLowerCase();
}

// Compares a domain with one official domain. Both may be host names; their registrable domains are compared.
// `brand` marks a comparison with the list of well-known brands rather than the company's own domain: it asks for a
// longer name before a typo or an added word counts, since a short brand such as meta or nike is also a common word.
export function compareDomains(candidateHost: string, officialHost: string, { brand = false } = {}): Comparison {
  const candidate = getDomain(candidateHost.toLowerCase()) ?? candidateHost.toLowerCase();
  const official = getDomain(officialHost.toLowerCase()) ?? officialHost.toLowerCase();
  const result = (technique: Technique, explanation: string): Comparison => ({
    candidate, official, technique, lookalike: technique !== 'same' && technique !== 'none', explanation,
  });
  if (candidate === official) {
    return result('same', `${candidate} is the same domain as ${official}.`);
  }
  const candidateName = decoded(getDomainWithoutSuffix(candidate) ?? candidate);
  const officialName = decoded(getDomainWithoutSuffix(official) ?? official);
  if (officialName.length < 3) {
    return result('none', `${official} is too short a name to compare reliably.`);
  }
  if (candidateName === officialName) {
    return result('different_tld', `${candidate} uses the same name as ${official} with a different ending. Companies sometimes own both, so check the company's own website.`);
  }
  const candidateSkeleton = skeleton(candidateName);
  const officialSkeleton = skeleton(officialName);
  if (candidateSkeleton === officialSkeleton) {
    return result('homoglyph', `${candidate} is written to look like ${official}, with look-alike characters or an added hyphen.`);
  }
  // Added words first: hr-deloitte is the brand plus a word, not a typo of it.
  const parts = candidateName.split(/[-_.]/).filter(Boolean);
  const officialParts = officialName.split(/[-_.]/).filter(Boolean);
  const containsName = officialSkeleton.length >= (brand ? 5 : 4) && candidateSkeleton.includes(officialSkeleton);
  if (containsName && parts.length > officialParts.length && parts.some((part) => BAIT_WORDS.test(part))) {
    return result('added_words', `${candidate} adds words to the name ${officialName}. This domain is not ${official}.`);
  }
  if (containsName && candidateSkeleton.length - officialSkeleton.length <= 12) {
    // The letters around the name, read as written (the skeleton would turn "hiring" into "hlrlng").
    const plainCandidate = candidateName.replace(/[-_.]/g, '');
    const plainOfficial = officialName.replace(/[-_.]/g, '');
    const rest = plainCandidate.includes(plainOfficial)
      ? plainCandidate.replace(plainOfficial, '')
      : candidateSkeleton.replace(officialSkeleton, '');
    if (BAIT_WORDS.test(rest) || (!brand && rest.length <= 4)) {
      return result('added_words', `${candidate} wraps the name ${officialName} in extra letters or words. This domain is not ${official}.`);
    }
  }
  const allowed = officialSkeleton.length >= 8 ? 2 : 1;
  if (officialSkeleton.length >= (brand ? 6 : 4) && levenshtein(candidateSkeleton, officialSkeleton) <= allowed) {
    return result('typo', `${candidate} is ${officialName.length >= 8 ? 'one or two letters' : 'one letter'} away from ${official}.`);
  }
  const subdomain = getSubdomain(candidateHost.toLowerCase()) ?? '';
  if (subdomain.split('.').some((label) => label && skeleton(label) === officialSkeleton)) {
    return result('subdomain_trick', `${candidateHost} puts "${officialName}" in front of another site, ${candidate}.`);
  }
  return result('none', `${candidate} does not look like ${official}.`);
}

// Compares a host with the official domain when one is known, and with every well-known brand.
// Returns the lookalikes found, the official domain's first.
export function findLookalikes(host: string, official?: string | null): Comparison[] {
  const targets = [...new Set([...(official ? [official] : []), ...KNOWN_BRANDS])];
  const found: Comparison[] = [];
  for (const target of targets) {
    const comparison = compareDomains(host, target, { brand: target !== official });
    if (comparison.technique === 'same') {
      return [];
    }
    // A different ending only matters against the company's own domain, not against every brand.
    if (comparison.lookalike && (comparison.technique !== 'different_tld' || target === official)) {
      found.push(comparison);
    }
  }
  return found;
}
