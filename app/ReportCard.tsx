'use client';

// The report card, drawn from the score_report tool result (never from the model's prose): the verdict, the score
// and one line of reason; what to do next; then four tabs of short rows (red flags, confirmed, unknown, verify
// yourself), each opening to its detail and source; and the two copy buttons.

import { useId, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Report, VerifyLink } from '../lib/checks/score.ts';
import { politeReply, reportToText } from '../lib/reportText.ts';
import type { Finding, RedFlag } from '../lib/types.ts';
import { AlertIcon, ArrowIcon, CheckIcon, LinkIcon, SearchIcon } from './icons.tsx';

// Reads a score_report result. Anything that is not a report, such as a tool error, draws nothing.
export function parseReport(result: string | null): Report | null {
  if (!result) {
    return null;
  }
  try {
    const value = JSON.parse(result) as Partial<Report>;
    return typeof value.verdict === 'string' && typeof value.score === 'number' && Array.isArray(value.redFlags)
      ? { nextSteps: [], verify: [], reason: '', ...value } as Report
      : null;
  } catch {
    return null;
  }
}

const TONE: Record<Report['verdict'], string> = {
  'High risk': 'high',
  Caution: 'caution',
  'No major warnings found': 'low',
};

const httpsOrNull = (url?: string | null) => (url && /^https:\/\//i.test(url) ? url : null);

function External({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>;
}

// Only https links are drawn as links, so a source can never be a javascript: or data: address.
function SourceLine({ finding }: { finding: Finding }) {
  const { label, url, quote } = finding.source;
  const safeUrl = httpsOrNull(url);
  return (
    <div className="source">
      {quote ? <q>{quote}</q> : null}
      <span>Source: {safeUrl ? <External href={safeUrl}>{label} ↗</External> : label}</span>
    </div>
  );
}

// A short row that opens to the detail and the source.
function Row({ finding }: { finding: Finding | RedFlag }) {
  const points = 'points' in finding ? finding.points : null;
  return (
    <li>
      <details className="row">
        <summary>
          <span className="row-title">{finding.title}</span>
          {points !== null ? (
            <span className={`points${points === 0 ? ' points-zero' : ''}`}>{points === 0 ? 'not scored' : `+${points}`}</span>
          ) : null}
        </summary>
        <div className="row-body">
          {finding.detail ? <p>{finding.detail}</p> : null}
          <SourceLine finding={finding} />
        </div>
      </details>
    </li>
  );
}

function VerifyRow({ link }: { link: VerifyLink }) {
  const url = httpsOrNull(link.url);
  return url ? (
    <li>
      <a className="verify-row" href={url} target="_blank" rel="noopener noreferrer nofollow">
        <span>
          <strong>{link.label}</strong>
          <small>{link.about}</small>
        </span>
        <span aria-hidden="true">↗</span>
      </a>
    </li>
  ) : null;
}

// A half-ring dial from 0 to 100, filled to the score in the verdict's colour.
export function ScoreDial({ score, max, tone }: { score: number; max: number; tone: string }) {
  const radius = 52;
  const length = Math.PI * radius;
  const filled = Math.max(0, Math.min(1, score / max)) * length;
  return (
    <div className={`dial dial-${tone}`} role="img" aria-label={`Risk score ${score} out of ${max}`}>
      <svg viewBox="0 0 128 74" aria-hidden="true">
        <path d="M12 66 A52 52 0 0 1 116 66" className="dial-track" />
        <path d="M12 66 A52 52 0 0 1 116 66" className="dial-fill" strokeDasharray={`${filled} ${length}`} />
      </svg>
      <div className="dial-value">
        <span>{score}</span>
        <small>/ {max} risk</small>
      </div>
    </div>
  );
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

function CopyButton({ label, value }: { label: string; value: () => string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  return (
    <button
      type="button"
      className="button button-ghost"
      onClick={async () => {
        setState((await copyText(value())) ? 'done' : 'failed');
        setTimeout(() => setState('idle'), 2000);
      }}
    >
      {state === 'done' ? 'Copied ✓' : state === 'failed' ? 'Copy failed' : label}
    </button>
  );
}

// The job the link pointed to, in one or two lines.
function JobLine({ report }: { report: Report }) {
  const { job } = report;
  if (!job) {
    return null;
  }
  const parts = [job.title, job.company, job.pay, job.location].filter(Boolean);
  const contacts = [...job.contacts.emails, ...job.contacts.phones, ...job.contacts.messaging];
  const pageUrl = httpsOrNull(job.url);
  return (
    <div className="job-line">
      <span className="job-line-label">Job page</span>
      <span>{parts.join(' · ') || 'No job details found'}</span>
      {contacts.length ? <span className="job-line-contact">Contact: {contacts.slice(0, 3).join(', ')}</span> : null}
      {pageUrl ? <External href={pageUrl}>Open ↗</External> : null}
    </div>
  );
}

type TabId = 'flags' | 'facts' | 'unknowns' | 'verify';

export function ReportCard({ report }: { report: Report }) {
  const tone = TONE[report.verdict] ?? 'caution';
  const ids = useId();
  const tabs: Array<{ id: TabId; label: string; icon: ReactNode; count: number }> = [
    { id: 'flags', label: 'Red flags', icon: <AlertIcon />, count: report.redFlags.length },
    { id: 'facts', label: 'Confirmed', icon: <CheckIcon />, count: report.facts.length },
    { id: 'unknowns', label: 'Unknown', icon: <SearchIcon />, count: report.unknowns.length },
    { id: 'verify', label: 'Verify yourself', icon: <LinkIcon />, count: report.verify.length },
  ];
  const [tab, setTab] = useState<TabId>(report.redFlags.length ? 'flags' : 'facts');

  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = tabs.findIndex((item) => item.id === tab);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step) {
      const next = tabs[(index + step + tabs.length) % tabs.length].id;
      setTab(next);
      document.getElementById(`${ids}-${next}`)?.focus();
    }
  };

  const rows = (items: Array<Finding | RedFlag>, empty: string) => (items.length
    ? <ul className="rows">{items.map((item, index) => <Row key={`${item.id}:${index}`} finding={item} />)}</ul>
    : <p className="empty">{empty}</p>);

  return (
    <section className={`report report-${tone}`} aria-label="Investigation report">
      <header className="report-head">
        <ScoreDial score={report.score} max={report.scoreMax} tone={tone} />
        <div className="report-verdict">
          <span className="kicker">Verdict</span>
          <h3>{report.verdict}</h3>
          {report.reason ? <p className="reason">{report.reason}</p> : null}
        </div>
      </header>

      {report.nextSteps.length ? (
        <div className="next-steps">
          <h4>What to do next</h4>
          <ul>
            {report.nextSteps.slice(0, 3).map((step) => (
              <li key={step}><ArrowIcon /><span>{step}</span></li>
            ))}
          </ul>
        </div>
      ) : null}

      <JobLine report={report} />

      <div className="report-tabs" role="tablist" aria-label="Report details">
        {tabs.map((item) => (
          <button key={item.id} type="button" role="tab" id={`${ids}-${item.id}`} aria-controls={`${ids}-panel`}
            aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1}
            className={`rtab rtab-${item.id}${tab === item.id ? ' is-active' : ''}`}
            onClick={() => setTab(item.id)} onKeyDown={onKey}>
            {item.icon}<span>{item.label}</span><span className="count">{item.count}</span>
          </button>
        ))}
      </div>
      <div id={`${ids}-panel`} role="tabpanel" aria-labelledby={`${ids}-${tab}`} className="report-panel" key={tab}>
        {tab === 'flags' ? rows(report.redFlags, 'No red flags from the checks that ran.') : null}
        {tab === 'facts' ? rows(report.facts, 'Nothing could be confirmed.') : null}
        {tab === 'unknowns' ? rows(report.unknowns, 'Every check returned an answer.') : null}
        {tab === 'verify' ? (report.verify.length
          ? <ul className="rows">{report.verify.map((link) => <VerifyRow key={link.url} link={link} />)}</ul>
          : <p className="empty">No links to check.</p>) : null}
      </div>

      <div className="report-actions">
        <CopyButton label="Copy report" value={() => reportToText(report)} />
        <CopyButton label="Copy polite reply" value={() => politeReply(report)} />
      </div>
      <details className="fine">
        <summary>How the score works</summary>
        <p>{report.method} {report.disclaimer}</p>
      </details>
    </section>
  );
}
