// Sites that show job pages only to signed-in members. JobProof never fetches them and never works around the login:
// the input card warns before sending, and read_job_link refuses them on the server. No dependencies, so the browser
// bundle can import it.

export const LOGIN_WALLED = ['linkedin.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'glassdoor.com',
  'glassdoor.co.uk', 'threads.net', 'tiktok.com'];

export function isLoginWalledHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return LOGIN_WALLED.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function loginWalledName(hostname: string): string | null {
  const host = hostname.toLowerCase();
  const domain = LOGIN_WALLED.find((entry) => host === entry || host.endsWith(`.${entry}`));
  if (!domain) {
    return null;
  }
  const names: Record<string, string> = { 'linkedin.com': 'LinkedIn', 'facebook.com': 'Facebook', 'instagram.com': 'Instagram',
    'x.com': 'X', 'twitter.com': 'X', 'glassdoor.com': 'Glassdoor', 'glassdoor.co.uk': 'Glassdoor', 'threads.net': 'Threads', 'tiktok.com': 'TikTok' };
  return names[domain] ?? domain;
}
