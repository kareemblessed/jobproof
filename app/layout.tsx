// The root layout, a server component. data-aic-theme="dark" puts AI Connect's chat panel in its dark theme, which
// globals.css then tints to JobProof's navy, slate and teal.

import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'JobProof: Is this job real?',
  description: 'Paste a job message or a job link and see the evidence: red flags, confirmed facts and unknowns, each with a source.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0b1322',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-aic-theme="dark">
      <body>{children}</body>
    </html>
  );
}
