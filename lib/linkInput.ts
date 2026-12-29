// Reads the job link the visitor typed in the input card. No dependencies beyond the login-wall list, so the browser
// bundle and the tests both load it.

import { loginWalledName } from './loginWalled.ts';

// The visitor's link, as the input card sends it: https only, with https:// added when no scheme was typed.
export function readLinkInput(value: string): { url: string } | { error: string } {
  const typed = value.trim();
  if (!typed) {
    return { error: 'Enter the job link.' };
  }
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { error: 'That does not look like a web address.' };
  }
  if (url.protocol !== 'https:') {
    return { error: 'Only https links can be checked. Copy the job text and paste it instead.' };
  }
  const walled = loginWalledName(url.hostname);
  if (walled) {
    return { error: `${walled} shows jobs only to signed-in members, so JobProof doesn't read it. Copy the job text from the page and paste it in the Paste message tab.` };
  }
  return { url: url.toString() };
}
