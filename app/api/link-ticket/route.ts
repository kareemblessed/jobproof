// Signs a job link the visitor typed in the page, so read_job_link will fetch it (see lib/net/linkTicket.ts).
// It checks the address's form and fetches nothing. Rate limited per visitor; stores nothing.

import { BlockedRequestError } from '../../../lib/net/safeFetch.ts';
import { issueTicket } from '../../../lib/net/linkTicket.ts';
import { createRateLimit, visitorAddress } from '../../../lib/rateLimit.mjs';

const limit = createRateLimit({ limit: 20, windowMs: 60_000 });
const MAX_BODY = 4_096;

export async function POST(request: Request): Promise<Response> {
  if (!limit(visitorAddress(request.headers, 'x-real-ip')).ok) {
    return Response.json({ error: 'Too many links. Wait a minute and try again.' }, { status: 429 });
  }
  const body = await request.text();
  if (body.length > MAX_BODY) {
    return Response.json({ error: 'The link is too long.' }, { status: 413 });
  }
  let url: unknown;
  try {
    url = (JSON.parse(body) as { url?: unknown }).url;
  } catch {
    return Response.json({ error: 'Send JSON with a url.' }, { status: 400 });
  }
  if (typeof url !== 'string' || url.length > 2_048) {
    return Response.json({ error: 'Send JSON with a url.' }, { status: 400 });
  }
  try {
    return Response.json(issueTicket(url), { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    const reason = error instanceof BlockedRequestError ? error.message : 'not a valid link';
    return Response.json({ error: `This link cannot be checked: ${reason}.` }, { status: 400 });
  }
}

function methodNotAllowed(): Response {
  return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'POST' } });
}

export const GET = methodNotAllowed;
