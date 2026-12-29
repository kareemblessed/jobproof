'use client';

// The visible progress of an investigation, drawn under the chat's answer while its tools run: four phases, each
// waiting, running or done, read from the turn's tool calls as they start and return.

import type { ChatTurn } from '@tensorpass/aiconnect-react';
import { CheckIcon } from './icons.tsx';

const PHASES = [
  { label: 'Reading the message and link', tools: ['read_job_link', 'analyze_message'] },
  { label: 'Checking domains and website', tools: ['check_domain', 'compare_domains', 'read_website'] },
  { label: 'Searching the web', tools: ['search_web', 'linkedin_links'] },
  { label: 'Scoring the evidence', tools: ['score_report'] },
] as const;

type PhaseState = 'waiting' | 'running' | 'done';

export function phaseStates(turn: ChatTurn): PhaseState[] {
  return PHASES.map((phase) => {
    const calls = turn.tools.filter((tool) => (phase.tools as readonly string[]).includes(tool.call.name));
    if (calls.length === 0) {
      return 'waiting';
    }
    return calls.some((tool) => tool.result === null) ? 'running' : 'done';
  });
}

export function CheckProgress({ turn }: { turn: ChatTurn }) {
  if (turn.tools.length === 0) {
    return null;
  }
  const states = phaseStates(turn);
  // A later phase that started means the earlier ones are over, even when the model skipped one.
  const lastStarted = states.findLastIndex((state) => state !== 'waiting');
  const shown = states.map((state, index) => (state === 'waiting' && index < lastStarted ? 'done' : state));
  const done = shown.filter((state) => state === 'done').length;
  const busy = shown.includes('running');
  return (
    <section className="progress" aria-label="Investigation progress" aria-live="polite">
      <div className="progress-head">
        <strong>{busy ? 'Investigating…' : 'Checks finished'}</strong>
        <span>{done}/{PHASES.length}</span>
      </div>
      <div className={`progress-bar${busy ? ' is-busy' : ''}`}><span style={{ width: `${(done / PHASES.length) * 100}%` }} /></div>
      <ol>
        {PHASES.map((phase, index) => (
          <li key={phase.label} className={`phase phase-${shown[index]}`}>
            <span className="phase-mark" aria-hidden="true">
              {shown[index] === 'done' ? <CheckIcon /> : shown[index] === 'running' ? <span className="spinner" /> : null}
            </span>
            <span>{phase.label}</span>
            <span className="sr-only">: {shown[index]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
