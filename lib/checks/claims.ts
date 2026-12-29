// Claims of a company's age in a text, such as "founded in 2009" or "15 years in business", to compare with the age
// of the company's domain. Only claims about the company are read: "5+ years of experience" in a job description is
// what the job asks of the candidate, so it is not a claim.

export interface AgeClaim {
  // The year the text says the company started.
  year: number;
  // The words of the claim, as written.
  quote: string;
}

const LEAD = String.raw`(?:over|more than|nearly|almost|about|around)?\s*`;
const PATTERNS: Array<{ pattern: RegExp; kind: 'year' | 'years' }> = [
  { pattern: /\b(?:founded|established|incorporated|launched|started|est\.?)(?:\s+(?:back\s+)?(?:in|on))?\s+((?:18|19|20)\d{2})\b/gi, kind: 'year' },
  { pattern: /\b(?:in business|operating|serving (?:clients|customers)|trusted|in the industry)\s+since\s+((?:18|19|20)\d{2})\b/gi, kind: 'year' },
  { pattern: /\b(?:since|from)\s+((?:18|19|20)\d{2}),?\s+(?:we|our company|the company)\b/gi, kind: 'year' },
  { pattern: new RegExp(String.raw`\b${LEAD}(\d{1,3})\+?\s+years?\s+(?:in business|in operation|of (?:history|service|excellence|operation)|serving (?:clients|customers))`, 'gi'), kind: 'years' },
  { pattern: new RegExp(String.raw`\b(?:we have|we've|we have been|we've been|our company has|the company has)\s+(?:been\s+)?(?:[a-z]+\s+){0,4}?for\s+${LEAD}(\d{1,3})\+?\s+years`, 'gi'), kind: 'years' },
];

// Every age claim in the text, oldest first. Years in the future and ages of 0 or 1 are not claims.
export function findAgeClaims(text: string, now: Date): AgeClaim[] {
  const thisYear = now.getUTCFullYear();
  const claims: AgeClaim[] = [];
  for (const { pattern, kind } of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const number = Number(match[1]);
      const year = kind === 'year' ? number : thisYear - number;
      if (year < 1800 || year > thisYear - 1 || (kind === 'years' && number < 2)) {
        continue;
      }
      claims.push({ year, quote: match[0].replace(/\s+/g, ' ').trim() });
    }
  }
  return claims.sort((a, b) => a.year - b.year);
}

// Whether a claim is older than the domain in a way worth a red flag: the domain is less than 3 years old and the
// claim puts the company at least 2 years before it. Old companies often registered their domain long after they
// started, so an old domain is never compared.
export function claimOutdatesDomain(claim: AgeClaim, domainAgeDays: number, now: Date): boolean {
  if (domainAgeDays >= 3 * 365) {
    return false;
  }
  const registeredYear = new Date(now.getTime() - domainAgeDays * 86_400_000).getUTCFullYear();
  return registeredYear - claim.year >= 2;
}
