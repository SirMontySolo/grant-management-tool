interface P {
  size?: number;
  className?: string;
}
const s = (size = 16) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
});

export const IconDashboard = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></svg>
);
export const IconGrants = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" /></svg>
);
export const IconOrg = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M3 21h18" /><path d="M5 21V7l7-4 7 4v14" /><path d="M9 21v-5h6v5" /><path d="M9 10h.01M15 10h.01M9 13h.01M15 13h.01" /></svg>
);
export const IconMoney = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></svg>
);
export const IconReport = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M9 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-3" /><rect x="9" y="2" width="6" height="4" rx="1" /><path d="M9 12l2 2 4-4" /></svg>
);
export const IconBudget = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M3 20h18" /><rect x="5" y="11" width="3.5" height="9" rx="1" /><rect x="10.5" y="6" width="3.5" height="14" rx="1" /><rect x="16" y="14" width="3.5" height="6" rx="1" /></svg>
);
export const IconShield = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" /></svg>
);
export const IconGlobe = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z" /></svg>
);
export const IconLibrary = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M4 19V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v14" /><path d="M4 19a2 2 0 0 0 2 2h13" /><path d="M9 7h6M9 11h6" /></svg>
);
export const IconSearch = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
);
export const IconClose = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M18 6 6 18M6 6l12 12" /></svg>
);
export const IconAlert = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
);
export const IconInfo = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></svg>
);
export const IconCheck = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M20 6 9 17l-5-5" /></svg>
);
export const IconClock = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);
export const IconDownload = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M20 21H4" /></svg>
);
export const IconPlus = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M12 5v14M5 12h14" /></svg>
);
export const IconArrowRight = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);
export const IconChevron = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="m9 6 6 6-6 6" /></svg>
);
export const IconMail = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
);
export const IconDoc = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" /><path d="M14 2v5h5" /></svg>
);
export const IconSun = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
export const IconMoon = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
);
export const IconFlag = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><path d="M4 22V4" /><path d="M4 4h12l-2 4 2 4H4" /></svg>
);
export const IconUsers = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16.5 5.3a3.5 3.5 0 0 1 0 6.4M18 20a6.4 6.4 0 0 0-2-4.6" /></svg>
);
export const IconAgent = ({ size, className }: P) => (
  <svg {...s(size)} className={className}><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 8V4.5" /><circle cx="12" cy="3.2" r="1.2" /><path d="M9.5 13h.01M14.5 13h.01" /><path d="M9.5 16h5" /><path d="M1.5 12.5v2M22.5 12.5v2" /></svg>
);
