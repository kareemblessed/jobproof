// check_domain: how old a domain is (its RDAP registration event, through rdap.org) and whether it can send and
// receive company mail (MX, SPF and DMARC, read through Google Public DNS over https). A lookup that fails is
// reported as unknown, never as a pass or a fail.

import { getDomain } from 'tldts';
import { safeFetch } from '../net/safeFetch.ts';

// A host name of letters, digits, hyphens and dots, as the schema accepts it. Punycode (xn--) is allowed.
export const DOMAIN_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

// A host name taken from what the model wrote: a bare domain, a URL or an email address. Only the host is kept, so
// the tools fetch fixed paths of a domain and never an address the model chose.
export function hostFrom(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  let host = value.trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^@/]*@/, '').split(/[/?#:\s]/)[0].replace(/\.$/, '');
  return host;
}

export type Check<T> = { status: 'ok'; value: T; source: string } | { status: 'unknown'; reason: string; source: string };

export interface DomainReport {
  domain: string;
  registered: Check<{ date: string; ageDays: number }>;
  exists: Check<boolean>;
  mx: Check<boolean>;
  spf: Check<boolean>;
  dmarc: Check<{ policy: string | null } | null>;
}

export const rdapUrl = (domain: string) => `https://rdap.org/domain/${encodeURIComponent(domain)}`;
export const dnsViewUrl = (name: string, type: string) => (
  `https://dns.google/query?name=${encodeURIComponent(name)}&rr_type=${type}`);
const dnsApiUrl = (name: string, type: string) => (
  `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`);

// The registrable domain of a host, such as example.co.uk for jobs.example.co.uk, or null for a host with no
// public suffix.
export function registrableDomain(host: string): string | null {
  const lower = host.trim().toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_PATTERN.test(lower)) {
    return null;
  }
  return getDomain(lower, { allowPrivateDomains: false });
}

interface DnsAnswer {
  Status: number;
  Answer?: Array<{ type: number; data: string }>;
}

async function dnsQuery(name: string, type: 'MX' | 'TXT' | 'NS'): Promise<DnsAnswer> {
  const response = await safeFetch(dnsApiUrl(name, type), {
    headers: { accept: 'application/dns-json' },
    timeoutMs: 5_000,
    maxBytes: 64 * 1024,
  });
  if (response.status !== 200) {
    throw new Error(`DNS lookup answered ${response.status}`);
  }
  return JSON.parse(response.text) as DnsAnswer;
}

const TXT_TYPE = 16;
const MX_TYPE = 15;
// DNS status 3 is NXDOMAIN: the name does not exist.
const NXDOMAIN = 3;

const txtValues = (answer: DnsAnswer) => (answer.Answer ?? [])
  .filter((record) => record.type === TXT_TYPE)
  .map((record) => record.data.replace(/^"|"$/g, '').replace(/"\s*"/g, ''));

export async function lookupRegistration(domain: string): Promise<DomainReport['registered']> {
  const source = rdapUrl(domain);
  try {
    const response = await safeFetch(source, {
      headers: { accept: 'application/rdap+json, application/json' },
      timeoutMs: 8_000,
      maxBytes: 256 * 1024,
    });
    if (response.status === 404) {
      return { status: 'unknown', reason: 'The registry has no public RDAP record for this domain.', source };
    }
    if (response.status !== 200) {
      return { status: 'unknown', reason: `The registry lookup answered ${response.status}.`, source };
    }
    const data = JSON.parse(response.text) as { events?: Array<{ eventAction?: string; eventDate?: string }> };
    const event = data.events?.find((entry) => entry.eventAction === 'registration');
    const time = event?.eventDate ? Date.parse(event.eventDate) : Number.NaN;
    if (Number.isNaN(time)) {
      return { status: 'unknown', reason: 'The registry record gives no registration date.', source };
    }
    const ageDays = Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
    return { status: 'ok', value: { date: new Date(time).toISOString().slice(0, 10), ageDays }, source };
  } catch {
    return { status: 'unknown', reason: 'The registry lookup failed or timed out.', source };
  }
}

export async function checkDomain(host: string): Promise<DomainReport> {
  const domain = registrableDomain(host);
  if (!domain) {
    throw new Error('not a public domain name');
  }
  const unknown = (source: string) => ({ status: 'unknown' as const, reason: 'The DNS lookup failed or timed out.', source });
  const [registered, mxAnswer, txtAnswer, dmarcAnswer] = await Promise.all([
    lookupRegistration(domain),
    dnsQuery(domain, 'MX').catch(() => null),
    dnsQuery(domain, 'TXT').catch(() => null),
    dnsQuery(`_dmarc.${domain}`, 'TXT').catch(() => null),
  ]);
  const mxSource = dnsViewUrl(domain, 'MX');
  const txtSource = dnsViewUrl(domain, 'TXT');
  const dmarcSource = dnsViewUrl(`_dmarc.${domain}`, 'TXT');
  const exists: DomainReport['exists'] = mxAnswer
    ? { status: 'ok', value: mxAnswer.Status !== NXDOMAIN, source: mxSource }
    : unknown(mxSource);
  const gone = exists.status === 'ok' && !exists.value;
  const mx: DomainReport['mx'] = mxAnswer && mxAnswer.Status !== 2
    ? { status: 'ok', value: !gone && (mxAnswer.Answer ?? []).some((record) => record.type === MX_TYPE && !/^0 \.$/.test(record.data)), source: mxSource }
    : unknown(mxSource);
  const spf: DomainReport['spf'] = txtAnswer && txtAnswer.Status !== 2
    ? { status: 'ok', value: txtValues(txtAnswer).some((value) => /^v=spf1\b/i.test(value)), source: txtSource }
    : unknown(txtSource);
  let dmarc: DomainReport['dmarc'] = unknown(dmarcSource);
  if (dmarcAnswer && dmarcAnswer.Status !== 2) {
    const record = txtValues(dmarcAnswer).find((value) => /^v=DMARC1\b/i.test(value));
    dmarc = {
      status: 'ok',
      value: record ? { policy: /\bp=(\w+)/i.exec(record)?.[1]?.toLowerCase() ?? null } : null,
      source: dmarcSource,
    };
  }
  return { domain, registered, exists, mx, spf, dmarc };
}
