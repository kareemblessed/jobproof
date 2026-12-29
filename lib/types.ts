// The shapes every check returns. Each claim carries the source a visitor can open to check it themselves.

export interface Source {
  // What the source is, such as "Your pasted message" or "RDAP registry record".
  label: string;
  // A link to the evidence or to the public record queried. Always https.
  url?: string;
  // A short excerpt of the pasted message that the claim rests on.
  quote?: string;
}

export interface Finding {
  id: string;
  title: string;
  detail: string;
  source: Source;
}

// A red flag adds `points` to the risk score, from the fixed weights in lib/checks/weights.ts.
export interface RedFlag extends Finding {
  points: number;
  critical: boolean;
}

export type Verdict = 'High risk' | 'Caution' | 'No major warnings found';
