'use client';

import { useEffect } from 'react';
import { finishSignIn } from '@tensorpass/aiconnect/callback';

export function FinishSignIn() {
  useEffect(() => {
    void finishSignIn();
  }, []);
  return <p style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>Signing you in…</p>;
}
