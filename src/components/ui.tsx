import { ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconAlert, IconCheck, IconClose, IconInfo } from './icons';
import { sentence, titleCase } from '../lib/format';

/* -------------------------------------------------------------- surfaces */

export function Card({
  title,
  sub,
  actions,
  children,
  flush,
  foot,
  className = '',
}: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  foot?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className={`card-body${flush ? ' flush' : ''}`}>{children}</div>
      {foot && <div className="card-foot">{foot}</div>}
    </section>
  );
}

export function Stat({
  label,
  value,
  note,
  meter,
  meterColor,
  tone,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  meter?: number;
  meterColor?: string;
  tone?: 'crit' | 'warn' | 'good';
}) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span
        className="stat-value"
        style={tone ? { color: `var(--${tone === 'crit' ? 'crit-ink' : tone === 'warn' ? 'warn-ink' : 'good-ink'})` } : undefined}
      >
        {value}
      </span>
      {note && <span className="stat-note">{note}</span>}
      {meter !== undefined && (
        <div className="stat-meter">
          <i style={{ width: `${Math.min(100, Math.max(0, meter * 100))}%`, background: meterColor }} />
        </div>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function Callout({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warn' | 'crit' | 'good' | 'neutral';
  children: ReactNode;
}) {
  const Icon = tone === 'crit' || tone === 'warn' ? IconAlert : tone === 'good' ? IconCheck : IconInfo;
  return (
    <div className={`callout ${tone === 'neutral' ? '' : tone}`}>
      <Icon size={15} />
      <div>{children}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- badges */

export type Tone = 'neutral' | 'good' | 'warn' | 'crit' | 'info' | 'plain';

export const Badge = ({ tone = 'neutral', title, children }: { tone?: Tone; title?: string; children: ReactNode }) => (
  <span className={`badge ${tone}`} title={title}>{children}</span>
);

export const StagePill = ({ stage }: { stage: string }) => (
  <span className={`stage ${stage}`}>{titleCase(stage)}</span>
);

const SEVERITY_TONE: Record<string, Tone> = { blocker: 'crit', warning: 'warn', advisory: 'info' };
export const SeverityBadge = ({ severity }: { severity: string }) => (
  <Badge tone={SEVERITY_TONE[severity] ?? 'neutral'}>
    <span className={`dot ${severity}`} aria-hidden />
    {severity === 'blocker' ? 'Blocker' : severity === 'warning' ? 'Warning' : 'Advisory'}
  </Badge>
);

const STATUS_TONES: Record<string, Tone> = {
  paid: 'good',
  accepted: 'good',
  approved: 'good',
  executed: 'good',
  passed: 'good',
  cleared: 'good',
  granted: 'good',
  received: 'info',
  under_review: 'info',
  submitted: 'info',
  sent: 'info',
  requested: 'info',
  pending: 'warn',
  pending_conditions: 'warn',
  partially_executed: 'warn',
  in_legal_review: 'warn',
  drafting: 'warn',
  changes_requested: 'warn',
  on_hold: 'warn',
  returned: 'warn',
  attention: 'warn',
  failed: 'crit',
  rejected: 'crit',
  blocked: 'crit',
  overdue: 'crit',
  withheld: 'crit',
};

export const StatusBadge = ({ status, label }: { status: string; label?: string }) => (
  <Badge tone={STATUS_TONES[status] ?? 'neutral'}>{label ?? sentence(status)}</Badge>
);

/* -------------------------------------------------------------- controls */

export function Btn({
  children,
  variant = 'default',
  size,
  ...rest
}: { variant?: 'default' | 'primary' | 'accent' | 'danger' | 'ghost'; size?: 'sm' } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`btn${variant !== 'default' ? ` ${variant}` : ''}${size ? ` ${size}` : ''} ${rest.className ?? ''}`}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          className={value === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: string; label: string; count?: number; critical?: boolean }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          className={`tab${value === t.id ? ' on' : ''}`}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && (
            <span className={`pip${t.critical ? ' crit' : ''}`}>{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- panels */

function useEscape(onClose: () => void) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [onClose]);
}

export function Modal({
  title,
  sub,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEscape(onClose);
  return createPortal(
    <div className="scrim modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Dialog'}>
        <header className="panel-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="panel-title">{title}</div>
            {sub && <div className="panel-sub">{sub}</div>}
          </div>
          <button className="x-btn" onClick={onClose} aria-label="Close">
            <IconClose size={15} />
          </button>
        </header>
        <div className="panel-body">{children}</div>
        {footer && <div className="panel-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({
  title,
  sub,
  onClose,
  children,
  footer,
}: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEscape(onClose);
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true">
        <header className="panel-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="panel-title">{title}</div>
            {sub && <div className="panel-sub">{sub}</div>}
          </div>
          <button className="x-btn" onClick={onClose} aria-label="Close">
            <IconClose size={15} />
          </button>
        </header>
        <div className="panel-body">{children}</div>
        {footer && <div className="panel-foot">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------ key/values */

export const KV = ({ children }: { children: ReactNode }) => <dl className="kv">{children}</dl>;
export const KVRow = ({ k, children }: { k: ReactNode; children: ReactNode }) => (
  <>
    <dt>{k}</dt>
    <dd>{children}</dd>
  </>
);

export const Defn = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="defn">
    <span className="defn-label">{label}</span>
    <span className="defn-value">{children}</span>
  </div>
);

/* --------------------------------------------------------------- loading */

export const Loading = ({ rows = 4 }: { rows?: number }) => (
  <div className="stack" aria-busy="true" aria-label="Loading">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="skeleton" style={{ height: i === 0 ? 58 : 38 }} />
    ))}
  </div>
);

/* --------------------------------------------------------------- tooltip */

export interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}
export function Tooltip({ tip }: { tip: TipState | null }) {
  if (!tip) return null;
  const pad = 14;
  const style: React.CSSProperties = {
    left: Math.min(tip.x + pad, window.innerWidth - 280),
    top: Math.max(8, tip.y - 12),
    transform: tip.y > window.innerHeight - 120 ? 'translateY(-100%)' : undefined,
  };
  return createPortal(
    <div className="tooltip" style={style}>
      {tip.content}
    </div>,
    document.body,
  );
}

export function useTooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const show = (e: { clientX: number; clientY: number }, content: ReactNode) =>
    setTip({ x: e.clientX, y: e.clientY, content });
  const hide = () => setTip(null);
  return { tip, show, hide };
}

/* ------------------------------------------------------------ text input */

export function Confirm({
  title,
  sub,
  confirmLabel = 'Confirm',
  tone = 'primary',
  requireReason,
  reasonLabel = 'Reason',
  reasonHint,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  sub?: ReactNode;
  confirmLabel?: string;
  tone?: 'primary' | 'danger' | 'accent';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonHint?: ReactNode;
  onConfirm: (reason: string) => void | Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const ok = !requireReason || reason.trim().length >= 10;

  return (
    <Modal
      title={title}
      sub={sub}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant={tone}
            disabled={!ok || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(reason.trim());
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Working…' : confirmLabel}
          </Btn>
        </>
      }
    >
      <div className="stack">
        {children}
        {requireReason && (
          <Field label={reasonLabel} hint={reasonHint ?? 'At least 10 characters. This is written to the audit trail.'}>
            <textarea
              ref={ref}
              className="ctl"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why is this acceptable, and what have you done about it?"
            />
          </Field>
        )}
      </div>
    </Modal>
  );
}
