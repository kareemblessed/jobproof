// The only way the server reaches the web. Every request:
// - goes to https on port 443, to a host name or a public IP, with no user name or password in the address;
// - resolves the host and refuses it when any of its addresses is private, local or reserved, and does so inside the
//   connection itself (undici's `connect.lookup`), so a DNS answer that changes between a check and the connection
//   (DNS rebinding) cannot reach an internal address;
// - follows at most MAX_REDIRECTS redirects by hand, checking each new address the same way;
// - stops after a timeout and reads at most a byte cap of the body.
// Errors carry a short reason and never the request's headers, so a secret sent in a header never reaches an error.

import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { isBlockedIp } from './ipBlock.ts';

export const MAX_REDIRECTS = 4;
export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_BYTES = 512 * 1024;

// Host names that never name a public site, whatever DNS says.
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.intranet', '.arpa', '.test',
  '.invalid', '.example'];

export class BlockedRequestError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'BlockedRequestError';
  }
}

// Checks an address before any request. Returns the parsed URL, or throws BlockedRequestError with the reason.
export function validateUrl(input: string | URL): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BlockedRequestError('not a valid address');
  }
  if (url.protocol !== 'https:') {
    throw new BlockedRequestError('only https addresses are allowed');
  }
  if (url.username || url.password) {
    throw new BlockedRequestError('addresses with credentials are not allowed');
  }
  if (url.port && url.port !== '443') {
    throw new BlockedRequestError('only the standard https port is allowed');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host)) {
    if (isBlockedIp(host)) {
      throw new BlockedRequestError('private or local addresses are not allowed');
    }
    return url;
  }
  if (!host.includes('.') || host === 'localhost' || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new BlockedRequestError('local host names are not allowed');
  }
  return url;
}

// The address a redirect leads to, checked as a first address is: https only, no credentials, no private host. The
// connection then checks its DNS answer too. Throws BlockedRequestError.
export function nextHop(location: string, from: URL): URL {
  let target: URL;
  try {
    target = new URL(location, from);
  } catch {
    throw new BlockedRequestError('the redirect address is not valid');
  }
  return validateUrl(target);
}

type Resolver = (hostname: string) => Promise<LookupAddress[]>;

const systemResolver: Resolver = (hostname) => new Promise((resolve, reject) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => (error ? reject(error) : resolve(addresses)));
});

// Resolves a host and refuses it unless every address it has is public. Exported for the tests.
export async function resolvePublic(hostname: string, resolver: Resolver = systemResolver): Promise<LookupAddress[]> {
  const addresses = await resolver(hostname);
  if (addresses.length === 0) {
    throw new BlockedRequestError('the host has no address');
  }
  if (addresses.some((entry) => isBlockedIp(entry.address))) {
    throw new BlockedRequestError('the host resolves to a private or local address');
  }
  return addresses;
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

// The lookup the connection itself uses, so the address checked is the address connected to.
export function makeSafeLookup(resolver: Resolver = systemResolver) {
  return (hostname: string, options: LookupOptions, callback: LookupCallback) => {
    resolvePublic(hostname, resolver).then((addresses) => {
      const wanted = options.family === 4 || options.family === 6
        ? addresses.filter((entry) => entry.family === options.family)
        : addresses;
      if (wanted.length === 0) {
        callback(Object.assign(new Error('no address of the requested family'), { code: 'ENOTFOUND' }), '');
        return;
      }
      if (options.all) {
        callback(null, wanted);
      } else {
        callback(null, wanted[0].address, wanted[0].family);
      }
    }, (error: Error) => callback(Object.assign(error, { code: 'EBLOCKED' }), ''));
  };
}

const agent = new Agent({
  connect: { lookup: makeSafeLookup() as never, timeout: 5_000 },
  headersTimeout: DEFAULT_TIMEOUT_MS,
  bodyTimeout: DEFAULT_TIMEOUT_MS,
});

export interface SafeFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  // Refuse the answer unless its content type starts with one of these.
  accept?: string[];
}

export interface SafeResponse {
  status: number;
  url: string;
  contentType: string;
  text: string;
  truncated: boolean;
}

// Reads at most `maxBytes` of a body and cancels the rest.
async function readCapped(body: ReadableStream<Uint8Array> | null, maxBytes: number) {
  if (!body) {
    return { text: '', truncated: false };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const room = maxBytes - size;
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, room));
      size += room;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

const USER_AGENT = 'IsThisJobReal/1.0 (job message checker; read-only)';

export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const signal = AbortSignal.timeout(timeoutMs);
  let url = validateUrl(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response;
    try {
      response = await undiciFetch(url, {
        method: options.method ?? 'GET',
        headers: { 'user-agent': USER_AGENT, ...options.headers },
        body: options.body,
        redirect: 'manual',
        signal,
        dispatcher: agent,
      });
    } catch (error) {
      // The cause names the reason (blocked, timeout, DNS) and never the request's headers.
      const cause = (error as { cause?: { code?: string; message?: string } }).cause;
      if (cause?.code === 'EBLOCKED') {
        throw new BlockedRequestError(cause.message ?? 'blocked');
      }
      throw new Error(signal.aborted ? 'the request timed out' : 'the site could not be reached');
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      await response.body?.cancel();
      if (hop === MAX_REDIRECTS) {
        throw new Error('too many redirects');
      }
      url = nextHop(response.headers.get('location') as string, url);
      if (options.method === 'POST') {
        throw new Error('a POST request was redirected');
      }
      continue;
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (options.accept && !options.accept.some((type) => contentType.toLowerCase().startsWith(type))) {
      await response.body?.cancel();
      throw new Error('the answer is not of the expected type');
    }
    const { text, truncated } = await readCapped(response.body as ReadableStream<Uint8Array> | null, maxBytes);
    return { status: response.status, url: url.toString(), contentType, text, truncated };
  }
  throw new Error('too many redirects');
}
