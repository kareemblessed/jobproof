// The landing page, a server component. JobChat holds the input card, the "Before you reply" card and the chat panel; the
// sections below it are plain server HTML.

import { AlertIcon, BriefcaseIcon, GlobeIcon, MailIcon, MessageIcon, PasteIcon, PersonIcon, ReportIcon, SearchIcon, TwinIcon } from './icons.tsx';
import { JobChat } from './JobChat.tsx';

const STEPS = [
  { icon: <PasteIcon />, title: 'Paste or link', text: 'Paste the recruiter\'s message, or give the job posting\'s link.' },
  { icon: <SearchIcon />, title: 'We investigate', text: 'Your AI pulls out the details; our server checks domains, the web and the job listing.' },
  { icon: <ReportIcon />, title: 'See the evidence', text: 'A risk score from fixed rules, with a source for every red flag, fact and unknown.' },
];

const CHECKS = [
  { icon: <MessageIcon />, title: 'Risky requests', text: 'Fees, checks to deposit, gift cards, crypto, ID or bank details.' },
  { icon: <AlertIcon />, title: 'Pressure', text: 'Urgency, no interview, pay that is too good for the work.' },
  { icon: <MailIcon />, title: 'Sender', text: 'Free email accounts, missing MX, SPF and DMARC records.' },
  { icon: <GlobeIcon />, title: 'Domain age', text: 'Registration date from the public RDAP registry.' },
  { icon: <TwinIcon />, title: 'Lookalikes', text: 'Domains dressed up as the company\'s or a well-known employer\'s.' },
  { icon: <BriefcaseIcon />, title: 'The listing', text: 'The same job on official job boards and the company site.' },
  { icon: <SearchIcon />, title: 'Scam reports', text: 'Public warnings that name the company or its recruiters.' },
  { icon: <PersonIcon />, title: 'The recruiter', text: 'Whether they appear connected to the company. Nothing more.' },
];

export default function Home() {
  return (
    <main>
      <JobChat />

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title">How it works</h2>
        <ol className="steps">
          {STEPS.map((step, index) => (
            <li key={step.title} className="step">
              <span className="step-icon">{step.icon}</span>
              <span className="step-number">Step {index + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="checks" aria-labelledby="checks-title">
        <h2 id="checks-title">What it checks</h2>
        <ul className="check-grid">
          {CHECKS.map((check) => (
            <li key={check.title} className="check">
              <span className="check-icon">{check.icon}</span>
              <h3>{check.title}</h3>
              <p>{check.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <footer className="site-footer">
        <p>
          JobProof never calls a job &ldquo;safe&rdquo;: no check can prove a job is real. A failed lookup shows as
          unknown. Verify through the company&apos;s own website before you share personal details or money.
        </p>
      </footer>
    </main>
  );
}
