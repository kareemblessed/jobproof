'use client';

// The client boundary: the "Before you reply" card, the input card (paste a message or give a job link) and the AI
// Connect chat panel that the Investigate button opens with the input already sent. The panel answers on the
// visitor's own AI account and calls the tools of /api/mcp.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AiConnect } from '@tensorpass/aiconnect';
import type { AiModuleHandle, ChatTurn } from '@tensorpass/aiconnect-react';
import { AiChatPanel, AiConnectProvider } from '@tensorpass/aiconnect-react';
import '@tensorpass/aiconnect-react/styles.css';
import { chatPolicy } from '../lib/chatPolicy.ts';
import { readLinkInput } from '../lib/linkInput.ts';
import { SAMPLES } from '../lib/samples.ts';
import { withOtherConcerns } from '../lib/turnConcerns.ts';
import { CheckProgress } from './CheckProgress.tsx';
import { BriefcaseIcon, CoinIcon, IdCardIcon, LinkIcon, MessageIcon, PasteIcon, SpellIcon } from './icons.tsx';
import { parseReport, ReportCard } from './ReportCard.tsx';

const MAX_MESSAGE = 8_000;

// The habits that stop most job scams, beside the input card.
const TIPS = [
  { icon: <CoinIcon />, text: 'Never pay a fee to get a job.' },
  { icon: <IdCardIcon />, text: 'Never send ID or bank details before verifying.' },
  { icon: <SpellIcon />, text: 'Check the sender\'s domain letter by letter.' },
  { icon: <BriefcaseIcon />, text: 'Find the role on the company\'s own careers page.' },
  { icon: <MessageIcon />, text: 'Be wary of moves to Telegram or WhatsApp.' },
];

// The site key is public and belongs in the bundle. Without one the chat still runs on AI Wallet or OpenRouter.
function createClient() {
  return new AiConnect({
    siteKey: process.env.NEXT_PUBLIC_TENSORPASS_SITE_KEY,
    signInCallback: '/aiconnect/callback',
  });
}

const TOOL_LABELS = {
  read_job_link: 'Reading the job link',
  analyze_message: 'Reading the message for red flags',
  check_domain: 'Checking domain age and mail records',
  compare_domains: 'Comparing with the official domain',
  read_website: 'Reading the company website',
  search_web: 'Searching the web',
  linkedin_links: 'Preparing LinkedIn search links',
  score_report: 'Scoring the evidence',
};

interface NeedsPaste {
  status: 'needs_paste';
  reason: string;
}

function needsPaste(turn: ChatTurn): NeedsPaste | null {
  const call = turn.tools.find((tool) => tool.call.name === 'read_job_link' && tool.result);
  try {
    const value = call ? JSON.parse(call.result as string) as Partial<NeedsPaste> : null;
    return value?.status === 'needs_paste' ? value as NeedsPaste : null;
  } catch {
    return null;
  }
}

// Under each answer: the report once the server scored it, else the progress of the checks, plus a notice when the
// job link could not be read. The report also carries what the turn's other checks found and the score did not count.
function renderTurn(turn: ChatTurn) {
  const scored = [...turn.tools].reverse().find((tool) => tool.call.name === 'score_report' && tool.result);
  const parsed = scored ? parseReport(scored.result) : null;
  const report = parsed
    ? withOtherConcerns(parsed, turn.tools.map((tool) => ({ name: tool.call.name, arguments: tool.call.arguments, result: tool.result })))
    : null;
  const blocked = needsPaste(turn);
  return (
    <>
      {blocked && !report ? (
        <div className="notice" role="status">
          <strong>This page can&apos;t be read automatically.</strong>
          <p>{blocked.reason} Copy the job text from the page and paste it in the <em>Paste message</em> tab instead.</p>
        </div>
      ) : null}
      {report ? <ReportCard report={report} /> : <CheckProgress turn={turn} />}
    </>
  );
}

type Tab = 'paste' | 'link';

export function JobChat() {
  const [client] = useState(createClient);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('paste');
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const panel = useRef<AiModuleHandle>(null);
  const ids = useId();

  // While the chat panel is open, the page makes room for it on desktop (see .panel-open in globals.css).
  useEffect(() => {
    document.documentElement.classList.toggle('panel-open', open);
    return () => document.documentElement.classList.remove('panel-open');
  }, [open]);

  const send = (question: string) => {
    setOpen(true);
    panel.current?.ask(question);
  };

  const investigate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (tab === 'paste') {
      if (message.trim().length < 20) {
        setError('Paste the whole message: at least a sentence or two.');
        return;
      }
      send(message.trim());
      return;
    }
    const parsed = readLinkInput(link);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setSending(true);
    try {
      // The server signs the link, so the tools will read this link and no other.
      const response = await fetch('/api/link-ticket', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: parsed.url }),
      });
      const body = await response.json() as { url?: string; ticket?: string; error?: string };
      if (!response.ok || !body.url || !body.ticket) {
        setError(body.error ?? 'This link cannot be checked right now.');
        return;
      }
      send(`Please investigate this job link: ${body.url}\nLink ticket: ${body.ticket}`);
    } catch {
      setError('This link cannot be checked right now. Try again, or paste the job text.');
    } finally {
      setSending(false);
    }
  };

  const tabButton = (value: Tab, label: string, icon: ReactNode) => (
    <button type="button" role="tab" id={`${ids}-tab-${value}`} aria-controls={`${ids}-panel`}
      aria-selected={tab === value} tabIndex={tab === value ? 0 : -1}
      className={`tab${tab === value ? ' is-active' : ''}`}
      onClick={() => { setTab(value); setError(null); }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          const next = value === 'paste' ? 'link' : 'paste';
          setTab(next);
          setError(null);
          document.getElementById(`${ids}-tab-${next}`)?.focus();
        }
      }}>
      {icon}<span>{label}</span>
    </button>
  );

  return (
    <AiConnectProvider client={client} locale="en">
      <section className="hero">
        <div className="brand fade-in">
          <span className="brand-mark" aria-hidden="true">JP</span>
          <span className="brand-name">JobProof</span>
        </div>
        <div className="hero-intro fade-in">
          <h1>Is this job real?</h1>
          <p className="lead">
            Paste a recruiter message or a job link. JobProof checks the sender, the domains, the job listing and the
            requests, then shows you the evidence with a source for every claim.
          </p>
        </div>

        <form className="input-card fade-in" onSubmit={investigate} noValidate>
          <div className="tabs" role="tablist" aria-label="What to check">
            {tabButton('paste', 'Paste message', <PasteIcon />)}
            {tabButton('link', 'Job link', <LinkIcon />)}
          </div>
          <div id={`${ids}-panel`} role="tabpanel" aria-labelledby={`${ids}-tab-${tab}`} className="tab-panel">
            {tab === 'paste' ? (
              <>
                <label htmlFor={`${ids}-message`} className="sr-only">Job message</label>
                <textarea id={`${ids}-message`} value={message} maxLength={MAX_MESSAGE} rows={8}
                  placeholder="Paste the whole email or chat message, including the sender's address and any links."
                  onChange={(event) => setMessage(event.target.value)} />
                <div className="field-meta">
                  <span>Try an example:</span>
                  {SAMPLES.map((sample) => (
                    <button key={sample.id} type="button" className="chip"
                      onClick={() => { setMessage(sample.text); setError(null); }}>{sample.label}</button>
                  ))}
                  <span className="counter">{message.length.toLocaleString()}/{MAX_MESSAGE.toLocaleString()}</span>
                </div>
              </>
            ) : (
              <>
                <label htmlFor={`${ids}-link`} className="field-label">Job posting link</label>
                <input id={`${ids}-link`} type="url" inputMode="url" autoComplete="off" spellCheck={false}
                  value={link} placeholder="https://jobs.example.com/openings/1234"
                  onChange={(event) => setLink(event.target.value)} />
                <p className="hint">
                  JobProof reads only this page. Sites that need a login, such as LinkedIn, can&apos;t be read: paste
                  the job text instead.
                </p>
              </>
            )}
          </div>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button type="submit" className="button button-primary" disabled={sending}>
            {sending ? 'Preparing…' : 'Investigate'}
          </button>
          <p className="privacy">Checked live, never stored on our server. Answers run on your own AI account.</p>
        </form>

        <aside className="tips-card fade-in fade-delay" aria-labelledby={`${ids}-tips`}>
          <h2 id={`${ids}-tips`}>Before you reply</h2>
          <ul>
            {TIPS.map((tip) => (
              <li key={tip.text}>
                <span className="tip-icon">{tip.icon}</span>
                <span>{tip.text}</span>
              </li>
            ))}
          </ul>
          <p className="tips-after">
            Already sent money or details? Call your bank now and report it at{' '}
            <a href="https://reportfraud.ftc.gov/" target="_blank" rel="noopener noreferrer">reportfraud.ftc.gov</a>.
          </p>
        </aside>
      </section>

      <AiChatPanel
        ref={panel}
        open={open}
        onOpenChange={(next) => setOpen(next)}
        hideLauncher
        mcp="/api/mcp"
        system={chatPolicy.instructions}
        guards={chatPolicy}
        title="JobProof"
        intro="Paste a job message, recruiter email or job link. I will check it and show the evidence."
        placeholder="Paste a message or ask about the report"
        toolLabels={TOOL_LABELS}
        renderToolResults={renderTurn}
        footer={'Checked live, never stored on our server.\u00a0'}
        credit
      />
    </AiConnectProvider>
  );
}
