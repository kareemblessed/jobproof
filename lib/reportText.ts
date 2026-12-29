// The two texts the report card copies: the report itself, and a polite reply asking the recruiter to verify.
// Both are built in the browser from the server's report, and nothing is sent anywhere.

import type { Report } from './checks/score.ts';
import type { Finding } from './types.ts';

const sourceLine = (finding: Finding) => {
  const parts = [finding.source.label];
  if (finding.source.quote) {
    parts.push(`"${finding.source.quote}"`);
  }
  if (finding.source.url) {
    parts.push(finding.source.url);
  }
  return `   Source: ${parts.join(' · ')}`;
};

export function reportToText(report: Report): string {
  const lines = [
    'JobProof report (Is this job real?)',
    `Verdict: ${report.verdict} (risk score ${report.score}/${report.scoreMax})`,
    ...(report.reason ? [report.reason] : []),
    `Checked: ${report.checkedAt}`,
    '',
    ...(report.nextSteps?.length ? ['What to do next', ...report.nextSteps.map((step) => `- ${step}`), ''] : []),
    `Red flags (${report.redFlags.length})`,
    ...report.redFlags.flatMap((flag) => [`- ${flag.title} (+${flag.points})`, `   ${flag.detail}`, sourceLine(flag)]),
    '',
    `Confirmed facts (${report.facts.length})`,
    ...report.facts.flatMap((fact) => [`- ${fact.title}`, sourceLine(fact)]),
    '',
    `Unknown (${report.unknowns.length})`,
    ...report.unknowns.flatMap((unknown) => [`- ${unknown.title}: ${unknown.detail}`, sourceLine(unknown)]),
    '',
    ...(report.verify?.length ? [`Verify yourself (${report.verify.length})`, ...report.verify.map((link) => `- ${link.label}: ${link.about} ${link.url}`), ''] : []),
    `Method: ${report.method}`,
    report.disclaimer,
  ];
  return lines.join('\n');
}

export function politeReply(report: Report): string {
  const { company, role, recruiterName } = report.extracted;
  const at = company ? ` at ${company}` : '';
  const domain = report.officialDomain ? ` (@${report.officialDomain})` : '';
  return [
    `Hello ${recruiterName ?? 'there'},`,
    '',
    `Thank you for reaching out about the ${role ?? 'position'}${at}. Before we go further, could you help me verify the opportunity?`,
    '',
    `1. A link to this job on ${company ? `${company}'s` : 'the company\'s'} official careers page or a major job board.`,
    `2. An email from your address on ${company ? `${company}'s` : 'the company\'s'} official domain${domain}.`,
    '3. Your full name and job title, so I can confirm your role with the company.',
    '',
    'As a rule, I don\'t share ID documents or bank details, and I don\'t make any payments, before a verified written offer.',
    'Thank you for understanding.',
    '',
    'Best regards,',
  ].join('\n');
}
