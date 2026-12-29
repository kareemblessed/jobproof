// Link tickets: proof that a job link was submitted by the visitor in the page, not built by the model.
// The page posts the visitor's link to /api/link-ticket, which signs it. The question sent to the model carries the
// link and its ticket, and read_job_link and score_report fetch a link only with a ticket that signs that exact link.
// The model cannot call /api/link-ticket (it is no tool), so it cannot obtain a ticket for an address of its own.
// Stateless: the ticket holds its expiry and an HMAC, so any server instance that shares the secret can check it.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { validateUrl } from './safeFetch.ts';

export const TICKET_TTL_MS = 60 * 60 * 1000;
const SIGNATURE_CHARS = 27; // 160 bits of the HMAC, in base64url

let processSecret: Buffer | null = null;

// LINK_TICKET_SECRET when set; else a key derived from the Tavily key, stable across instances; else a random key for
// this process, which suits one local server.
function secret(): Buffer {
  const configured = process.env.LINK_TICKET_SECRET;
  if (configured) {
    return Buffer.from(configured, 'utf8');
  }
  const tavily = process.env.TAVILY_API_KEY;
  if (tavily) {
    return createHmac('sha256', tavily).update('jobproof-link-ticket-v1').digest();
  }
  processSecret ??= randomBytes(32);
  return processSecret;
}

// The form of a link that is signed and compared: parsed, https only, no fragment.
export function normalizeLink(link: string): string {
  const url = validateUrl(link.trim());
  url.hash = '';
  return url.toString();
}

const sign = (expiry: string, link: string) => createHmac('sha256', secret())
  .update(`${expiry}\n${link}`).digest('base64url').slice(0, SIGNATURE_CHARS);

export function issueTicket(link: string, now = Date.now()): { url: string; ticket: string } {
  const url = normalizeLink(link);
  const expiry = (now + TICKET_TTL_MS).toString(36);
  return { url, ticket: `${expiry}.${sign(expiry, url)}` };
}

export type TicketCheck = { ok: true; url: string } | { ok: false; reason: string };

export function verifyTicket(link: string, ticket: string, now = Date.now()): TicketCheck {
  let url: string;
  try {
    url = normalizeLink(link);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'not a valid link' };
  }
  const match = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{27})$/.exec(ticket.trim());
  if (!match) {
    return { ok: false, reason: 'the link ticket is missing or malformed' };
  }
  const [, expiry, signature] = match;
  const expected = Buffer.from(sign(expiry, url));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: 'the link ticket does not match this link' };
  }
  if (Number.parseInt(expiry, 36) < now) {
    return { ok: false, reason: 'the link ticket has expired; submit the link again' };
  }
  return { ok: true, url };
}
