// analyze_message: fixed rules over the pasted text, and the addresses, links and pay it contains. The text is data:
// it is matched against patterns and never followed as instructions. Nothing here keeps the text after the call.

import { getDomain, getHostname, parse } from 'tldts';
import type { RedFlag } from '../types.ts';
import { CRITICAL_FLAGS, WEIGHTS } from './weights.ts';
import type { FlagId } from './weights.ts';

export const MAX_MESSAGE_LENGTH = 8_000;
const MAX_ITEMS = 10;

const FTC_JOB_SCAMS = 'https://consumer.ftc.gov/articles/job-scams';
const FTC_FAKE_CHECKS = 'https://consumer.ftc.gov/articles/how-spot-avoid-and-report-fake-check-scams';

export const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk',
  'live.com', 'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'gmx.com',
  'gmx.net', 'gmx.de', 'mail.com', 'yandex.com', 'yandex.ru', 'mail.ru', 'zohomail.com', 'tutanota.com', 'qq.com',
  '163.com', '126.com', 'rediffmail.com', 'web.de', 'inbox.com', 'hushmail.com',
]);

export const LINK_SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at',
  'tiny.cc', 'rb.gy', 'lnkd.in', 'bl.ink', 'short.io', 't.ly', 's.id', 'v.gd', 'qr.ae',
]);

interface Rule {
  id: FlagId;
  title: string;
  detail: string;
  reference: string;
  patterns: RegExp[];
}

const RULES: Rule[] = [
  {
    id: 'upfront_fee',
    title: 'Asks you to pay a fee',
    detail: 'Real employers do not charge for training, equipment, registration or background checks.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /\b(?:registration|training|onboarding|application|processing|certification|placement|starter[- ]kit|equipment|visa|background[- ]check|admin(?:istration)?|activation|enrollment)\s+(?:fee|cost|charge|payment)s?\b/i,
      /\b(?:pay|send|deposit|transfer|purchase|buy)\b[^.\n]{0,50}\b(?:fee|starter kit|training (?:kit|materials|course)|software license|equipment)\b/i,
      /\brefundable\b[^.\n]{0,40}\b(?:fee|deposit|payment)\b/i,
    ],
  },
  {
    id: 'payment_method',
    title: 'Mentions checks, gift cards or crypto payments',
    detail: 'Scams often send a check to deposit and ask you to send part of it back, or ask for gift cards or crypto.',
    reference: FTC_FAKE_CHECKS,
    patterns: [
      /\b(?:check|cheque)\b[^.\n]{0,60}\b(?:deposit|mobile deposit|cash it|send (?:back|the (?:rest|balance|remaining)))\b/i,
      /\b(?:deposit|cash)\b[^.\n]{0,40}\b(?:check|cheque)\b/i,
      /\bgift ?cards?\b/i,
      /\b(?:bitcoin|btc|usdt|crypto(?:currency)?|ethereum)\b[^.\n]{0,40}\b(?:pay|send|wallet|transfer|deposit)\b/i,
      /\b(?:pay|send|wallet|transfer|deposit)\b[^.\n]{0,40}\b(?:bitcoin|btc|usdt|crypto(?:currency)?|ethereum)\b/i,
      /\b(?:zelle|cash ?app|venmo|western union|moneygram)\b/i,
    ],
  },
  {
    id: 'id_request',
    title: 'Asks for ID documents or your SSN',
    detail: 'ID scans and Social Security numbers belong in a formal hiring process, after an offer you verified.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /\b(?:ssn|social security (?:number|card|no\.?))\b/i,
      /\b(?:copy|scan|photo|picture|image|front and back)\b[^.\n]{0,40}\b(?:passport|driver'?s? licen[cs]e|id card|national id|identity card|state id)\b/i,
      /\b(?:send|provide|upload|submit|share)\b[^.\n]{0,40}\b(?:passport|driver'?s? licen[cs]e|id card|national id|identity card|state id|ssn)\b/i,
      /\bselfie\b[^.\n]{0,30}\b(?:id|passport|licen[cs]e)\b/i,
    ],
  },
  {
    id: 'bank_request',
    title: 'Asks for bank or card details',
    detail: 'Bank details for payroll come through a verified HR system after you sign an offer, not in a first message.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /\b(?:bank (?:account|details|info(?:rmation)?|login|statement|name)|routing (?:number|no\.?)|account (?:number|no\.?)|online banking|iban|sort code|swift code)\b/i,
      /\b(?:debit|credit) card (?:number|details|info(?:rmation)?)\b/i,
      /\b(?:card|bank)\b[^.\n]{0,20}\bpin\b/i,
    ],
  },
  {
    id: 'messaging_move',
    title: 'Moves the conversation to WhatsApp, Telegram or Signal',
    detail: 'Recruiters of real companies interview through company email, phone or video tools.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /\bwhats\s?app\b/i,
      /\btelegram\b/i,
      /\b(?:on|via|through|download|install) signal\b/i,
      /\bsignal (?:app|messenger)\b/i,
      /\bwa\.me\//i,
      /\bt\.me\//i,
      /\b(?:wickr|google hangouts|hangouts chat|wire app|threema)\b/i,
    ],
  },
  {
    id: 'unrealistic_pay',
    title: 'Pay that seems too high for the work',
    detail: 'Very high pay for simple or no-experience work is a common lure.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /[$£€]\s?(?:[4-9]\d|\d{3,})(?:\.\d+)?\s*(?:\/|per|an|a)\s*(?:hour|hr)\b[^\n]{0,80}\b(?:no experience|no skills|from home|part[- ]time|flexible)\b/i,
      /\b(?:no experience|no skills|from home|part[- ]time)\b[^\n]{0,80}[$£€]\s?(?:[4-9]\d|\d{3,})(?:\.\d+)?\s*(?:\/|per|an|a)\s*(?:hour|hr)\b/i,
      /\b(?:earn|make|get)\b[^.\n]{0,20}[$£€]\s?(?:[3-9]\d{2}|\d{4,})(?:,\d{3})*\s*(?:\/|per|a|every|each)?\s*(?:day|daily)\b/i,
      /[$£€]\s?(?:[3-9]\d{2}|\d{1,3},\d{3}|\d{4,})\s*(?:\/|per|a|every|each)\s*day\b/i,
    ],
  },
  {
    id: 'no_interview',
    title: 'Offers the job without an interview',
    detail: 'A real hiring process includes at least one conversation before an offer.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /\b(?:no|without (?:an?|any)) (?:interview|interviews|interview process)\b/i,
      /\b(?:you(?:'ve| have) been|you are|you're) (?:selected|hired|shortlisted|approved) (?:for|as)\b/i,
      /\bhired (?:immediately|instantly|on the spot|today)\b/i,
    ],
  },
  {
    id: 'urgency',
    title: 'Pushes you to act fast',
    detail: 'Pressure to reply or pay quickly leaves you no time to check.',
    reference: FTC_JOB_SCAMS,
    patterns: [
      /\b(?:urgent(?:ly)?|immediately|asap|act now|right away|as soon as possible)\b/i,
      /\bwithin (?:the next )?(?:\d{1,2}|twenty[- ]four|forty[- ]eight) ?(?:hours?|hrs?|minutes?)\b/i,
      /\b(?:today only|limited (?:slots?|spots?|positions?|openings?)|only \d+ (?:slots?|spots?|positions?) left|offer expires?)\b/i,
    ],
  },
];

// A short excerpt around a match, so the report quotes the words the flag rests on.
export function excerpt(text: string, index: number, length: number, room = 50): string {
  const start = Math.max(0, index - room);
  const end = Math.min(text.length, index + length + room);
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`.slice(0, 220);
}

const EMAIL = /[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}/gi;
const URL_WITH_SCHEME = /\bhttps?:\/\/[^\s<>"'`)\]}]+/gi;
// Bare host names such as acme-careers.com/apply or www.example.org, not preceded by @ (an email) or by a letter.
const BARE_HOST = /(?<![@\w.-])(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,6}[a-z]{2,24}(?:\/[^\s<>"'`)\]}]*)?/gi;

function trimPunctuation(value: string): string {
  return value.replace(/[.,;:!?]+$/, '');
}

export interface Extracted {
  emails: string[];
  links: string[];
  // The registrable domains of the emails and the links, such as example.co.uk.
  domains: string[];
  emailDomains: string[];
  linkDomains: string[];
  payMentions: string[];
}

// The emails, links and pay the text names. Only hosts with a known public suffix count, so "file.txt" or "e.g." do not.
export function extract(text: string): Extracted {
  const emails = [...new Set((text.match(EMAIL) ?? []).map((email) => trimPunctuation(email.toLowerCase())))]
    .slice(0, MAX_ITEMS);
  const withoutEmails = text.replace(EMAIL, ' ');
  const candidates = [
    ...(withoutEmails.match(URL_WITH_SCHEME) ?? []),
    ...(withoutEmails.replace(URL_WITH_SCHEME, ' ').match(BARE_HOST) ?? []),
  ].map(trimPunctuation);
  const links: string[] = [];
  for (const candidate of candidates) {
    const info = parse(candidate);
    if (!info.domain || !info.isIcann || info.isIp) {
      continue;
    }
    const normalized = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    if (!links.includes(normalized)) {
      links.push(normalized);
    }
    if (links.length >= MAX_ITEMS) {
      break;
    }
  }
  const emailDomains = [...new Set(emails.map((email) => getDomain(email.split('@')[1]) ?? '').filter(Boolean))];
  const linkDomains = [...new Set(links.map((link) => getDomain(getHostname(link) ?? '') ?? '').filter(Boolean))];
  const payMentions = [...new Set((text.match(
    /[$£€]\s?\d[\d,]*(?:\.\d+)?\s*(?:k\b)?(?:\s*(?:-|to)\s*[$£€]?\s?\d[\d,]*(?:\.\d+)?\s*k?)?(?:\s*(?:\/|per|an|a|every)\s*(?:hour|hr|day|week|month|year|annum|yr))?/gi,
  ) ?? []).map((pay) => pay.trim()))].slice(0, 5);
  return {
    emails,
    links,
    domains: [...new Set([...emailDomains, ...linkDomains])],
    emailDomains,
    linkDomains,
    payMentions,
  };
}

export interface MessageAnalysis {
  flags: RedFlag[];
  extracted: Extracted;
}

function flag(id: FlagId, title: string, detail: string, source: RedFlag['source']): RedFlag {
  return { id, title, detail, points: WEIGHTS[id], critical: CRITICAL_FLAGS.has(id), source };
}

// Where the text came from: the visitor's pasted message by default, or the job page read from their link, whose
// address then becomes each flag's source link.
export interface TextOrigin {
  label: string;
  url?: string;
}

const PASTED: TextOrigin = { label: 'Your pasted message' };

// Runs every rule once. A rule adds one flag, quoting the first match.
export function analyzeMessage(text: string, senderAddress?: string, origin: TextOrigin = PASTED): MessageAnalysis {
  const message = text.slice(0, MAX_MESSAGE_LENGTH);
  const flags: RedFlag[] = [];
  for (const rule of RULES) {
    for (const pattern of rule.patterns) {
      const match = pattern.exec(message);
      if (match) {
        flags.push(flag(rule.id, rule.title, rule.detail, {
          label: origin.label,
          quote: excerpt(message, match.index, match[0].length),
          url: origin.url ?? rule.reference,
        }));
        break;
      }
    }
  }
  const extracted = extract(senderAddress ? `${message}\n${senderAddress}` : message);
  const freeDomain = extracted.emails.find((email) => FREE_EMAIL_DOMAINS.has(email.split('@')[1]));
  if (freeDomain) {
    flags.push(flag('free_email', 'Recruiter writes from a free email account',
      `${freeDomain.split('@')[1]} is a free email service. Recruiters at real companies usually write from the company's own domain.`,
      { label: origin.label, quote: freeDomain, url: origin.url ?? FTC_JOB_SCAMS }));
  }
  const shortened = extracted.links.find((link) => LINK_SHORTENERS.has((getHostname(link) ?? '').replace(/^www\./, '')));
  if (shortened) {
    flags.push(flag('link_shortener', 'Uses a link shortener that hides where it goes',
      'A shortened link hides its real destination. Open the company\'s careers page yourself instead.',
      { label: origin.label, quote: shortened, url: origin.url ?? FTC_JOB_SCAMS }));
  }
  return { flags, extracted };
}
