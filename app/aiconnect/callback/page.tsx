// The return page of the web sign ins (OpenRouter, TensorPass). It does nothing else, so the popup never loads the
// whole site, and search engines leave it out.

import type { Metadata } from 'next';
import { FinishSignIn } from './FinishSignIn.tsx';

export const metadata: Metadata = { title: 'Signing in…', robots: { index: false, follow: false } };

export default function CallbackPage() {
  return <FinishSignIn />;
}
