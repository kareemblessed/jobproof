// Small line icons, drawn inline so the page loads no icon font and the CSP needs no extra source.

import type { ReactNode, SVGProps } from 'react';

function Icon({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
      {children}
    </svg>
  );
}

export const PasteIcon = () => <Icon><rect x="6" y="4" width="12" height="17" rx="2" /><path d="M9 4.5V3h6v1.5M9 10h6M9 14h6M9 18h3" /></Icon>;
export const SearchIcon = () => <Icon><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></Icon>;
export const ReportIcon = () => <Icon><path d="M12 3 4.5 6v5.5c0 4.3 3.1 8 7.5 9.5 4.4-1.5 7.5-5.2 7.5-9.5V6L12 3Z" /><path d="m8.8 12 2.2 2.2 4.4-4.4" /></Icon>;
export const MessageIcon = () => <Icon><path d="M4 5h16v11H8l-4 4V5Z" /><path d="M8 9h8M8 12h5" /></Icon>;
export const GlobeIcon = () => <Icon><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17" /></Icon>;
export const MailIcon = () => <Icon><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></Icon>;
export const TwinIcon = () => <Icon><rect x="3" y="6" width="9" height="12" rx="2" /><rect x="12" y="6" width="9" height="12" rx="2" opacity="0.55" /><path d="M6 10h3M15 10h3" /></Icon>;
export const BriefcaseIcon = () => <Icon><rect x="3.5" y="7" width="17" height="12" rx="2" /><path d="M9 7V5h6v2M3.5 12h17" /></Icon>;
export const AlertIcon = () => <Icon><path d="M12 4 2.8 19.5h18.4L12 4Z" /><path d="M12 10v4M12 17h.01" /></Icon>;
export const PersonIcon = () => <Icon><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></Icon>;
export const LinkIcon = () => <Icon><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></Icon>;
export const CoinIcon = () => <Icon><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.5-.8-1.5-1.3-2.8-1.3-1.6 0-2.8.8-2.8 2s1.1 1.7 2.8 2.1c1.7.4 2.8 1 2.8 2.2s-1.2 2-2.8 2c-1.4 0-2.4-.5-2.9-1.4M12 6.3v1.6M12 16v1.7" /></Icon>;
export const IdCardIcon = () => <Icon><rect x="3" y="5.5" width="18" height="13" rx="2" /><circle cx="8.5" cy="11" r="2" /><path d="M5.8 15.5c.5-1.3 1.5-2 2.7-2s2.2.7 2.7 2M14 10h4M14 13h3" /></Icon>;
export const SpellIcon = () => <Icon><path d="M3.5 17 7 7l3.5 10M4.7 13.5h4.6" /><circle cx="17" cy="14" r="3" /><path d="m19.2 16.2 2.3 2.3" /></Icon>;
export const ArrowIcon = () => <Icon><path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5" /></Icon>;
export const CheckIcon = () => <Icon><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>;
export const DotIcon = () => <Icon><circle cx="12" cy="12" r="3" /></Icon>;
