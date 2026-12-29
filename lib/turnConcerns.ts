// The report card's last check. score_report scores what the server checks itself, but in the same chat turn the AI
// may have run other tools: check_domain on a domain the report does not cover, compare_domains, analyze_message on
// other text. Their results come from this server, not from the model's prose, so a concern in them is real. When the
// report does not already show it, it is added as a red flag that adds no points, and "No major warnings found" turns
// into "Caution": the card never says there is nothing to worry about while another check found something.

import type { Report } from './checks/score.ts';
import { SIX_MONTHS_DAYS } from './checks/weights.ts';
import type { RedFlag } from './types.ts';

export interface ToolRun {
  name: string;
  arguments?: Record<string, unknown>;
  result: string | null;
}

const parse = (value: string | null): Record<string, unknown> | null => {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
};

const str = (value: unknown) => (typeof value === 'string' ? value : null);
const https = (value: unknown) => (typeof value === 'string' && value.startsWith('https://') ? value : undefined);

const concern = (key: string, title: string, detail: string, label: string, url?: string): RedFlag => ({
  id: `other_check:${key}`,
  title,
  detail: `${detail} Found by another check in this chat; it is not part of the score.`,
  points: 0,
  critical: false,
  source: { label, url },
});

// Whether the report already shows a red flag of these kinds about this domain.
const covered = (report: Report, domain: string, kinds: RegExp) => report.redFlags.some(
  (flag) => kinds.test(flag.id) && flag.title.toLowerCase().includes(domain.toLowerCase()),
);

export function otherConcerns(report: Report, runs: ToolRun[]): RedFlag[] {
  const found: RedFlag[] = [];
  for (const run of runs) {
    const result = parse(run.result);
    if (!result) {
      continue;
    }
    if (run.name === 'check_domain') {
      const domain = str(result.domain);
      if (!domain) {
        continue;
      }
      const exists = result.exists as { status?: string; value?: unknown; source?: string } | undefined;
      const registered = result.registered as { status?: string; value?: { ageDays?: number; date?: string }; source?: string } | undefined;
      if (exists?.status === 'ok' && exists.value === false && !covered(report, domain, /^domain_not_found$/)) {
        found.push(concern(`missing:${domain}`, `${domain} does not exist`, 'DNS has no record of it.', 'Google Public DNS', https(exists.source)));
      }
      const age = registered?.status === 'ok' ? registered.value?.ageDays : undefined;
      if (typeof age === 'number' && age < 365 && !covered(report, domain, /^domain_age_/)) {
        found.push(concern(`age:${domain}`,
          age < SIX_MONTHS_DAYS ? `${domain} is less than 6 months old` : `${domain} is less than a year old`,
          `Registered on ${registered?.value?.date ?? 'an unknown date'}.`, 'RDAP registry record', https(registered?.source)));
      }
    } else if (run.name === 'compare_domains') {
      const official = result.official as { candidate?: string; official?: string; lookalike?: boolean; explanation?: string } | null;
      const brands = Array.isArray(result.lookalikesOfKnownBrands) ? result.lookalikesOfKnownBrands as Array<typeof official> : [];
      for (const comparison of [official, ...brands]) {
        const candidate = str(comparison?.candidate);
        const target = str(comparison?.official);
        if (comparison?.lookalike && candidate && target && !covered(report, candidate, /^(?:lookalike_domain|different_tld)$/)) {
          found.push(concern(`lookalike:${candidate}:${target}`, `${candidate} looks like ${target}`,
            str(comparison.explanation) ?? 'It is written to look like another domain.', 'Domain comparison', `https://${target}`));
        }
      }
    } else if (run.name === 'analyze_message') {
      const flags = Array.isArray(result.flags) ? result.flags as Array<Partial<RedFlag>> : [];
      const ids = new Set(report.redFlags.map((flag) => flag.id));
      for (const flag of flags) {
        if (typeof flag.id === 'string' && typeof flag.title === 'string' && !ids.has(flag.id)) {
          found.push(concern(`message:${flag.id}`, flag.title, str(flag.detail) ?? '', 'Message check', https(flag.source?.url)));
        }
      }
    }
  }
  const seen = new Set<string>();
  return found.filter((flag) => !seen.has(flag.id) && (seen.add(flag.id), true));
}

// The report as the card shows it: with the other checks' concerns added, and never "No major warnings found" when
// there is one.
export function withOtherConcerns(report: Report, runs: ToolRun[]): Report {
  const extra = otherConcerns(report, runs);
  if (extra.length === 0) {
    return report;
  }
  const downgraded = report.verdict === 'No major warnings found';
  return {
    ...report,
    verdict: downgraded ? 'Caution' : report.verdict,
    redFlags: [...report.redFlags, ...extra],
    reason: downgraded
      ? `The score found no major warnings, but another check found: ${extra[0].title}${extra.length > 1 ? ` (+${extra.length - 1} more)` : ''}.`
      : report.reason,
  };
}
