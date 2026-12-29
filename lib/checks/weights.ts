// The fixed weights of the risk score. Only the server reads them: score_report adds the points of every red flag its
// own checks found, caps the sum at 100, and picks the verdict from the thresholds below. Nothing the model sends can
// change a weight, add a flag or remove one.

export const WEIGHTS = {
  // From the message text (analyze_message).
  upfront_fee: 35,
  payment_method: 30,
  id_request: 25,
  bank_request: 25,
  messaging_move: 20,
  unrealistic_pay: 15,
  no_interview: 10,
  urgency: 10,
  free_email: 15,
  link_shortener: 10,
  // From the domains (check_domain).
  domain_not_found: 30,
  domain_age_under_30_days: 30,
  domain_age_under_180_days: 15,
  domain_age_under_1_year: 5,
  no_mx: 10,
  no_spf: 5,
  no_dmarc: 5,
  // From the comparison with the official domain or a well-known brand (compare_domains).
  lookalike_domain: 35,
  different_tld: 15,
  // A claim of age in the message, the job page or the company's search result that is older than its domain.
  claims_older_than_domain: 20,
  // From the web (search_web).
  scam_reports: 10,
} as const;

export type FlagId = keyof typeof WEIGHTS;

// Asking for money, ID documents or bank details are the flags that decide the verdict on their own.
export const CRITICAL_FLAGS: ReadonlySet<FlagId> = new Set<FlagId>([
  'upfront_fee', 'payment_method', 'id_request', 'bank_request', 'lookalike_domain', 'domain_not_found',
]);

// "Less than 6 months old" for a domain.
export const SIX_MONTHS_DAYS = 183;

export const MAX_SCORE = 100;
export const HIGH_RISK_AT = 60;
export const CAUTION_AT = 25;
