import { ReactNode, useMemo } from 'react';
import { Tooltip, useTooltip } from './ui';
import { monthLabel, usd, usdShort, num } from '../lib/format';

/* Rounded-top bar path: the data end away from the baseline is rounded, the
   end anchored to the baseline is square. */
function barPath(x: number, y: number, w: number, h: number, r = 4) {
  const rr = Math.min(r, w / 2, Math.max(0, h));
  if (h <= 0.5) return '';
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
}
function barPathH(x: number, y: number, w: number, h: number, r = 4) {
  const rr = Math.min(r, h / 2, Math.max(0, w));
  if (w <= 0.5) return '';
  return `M${x},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h - rr} Q${x + w},${y + h} ${x + w - rr},${y + h} L${x},${y + h} Z`;
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <span className="legend-swatch" style={{ background: i.color }} aria-hidden />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------
   Cash out by month: one measure (dollars disbursed) in two states.
   A sequential split of one hue, not two categorical colours — forecast is
   the same money, just not yet gone.
   ------------------------------------------------------------------------ */
/* A month with no money moving is information, not a gap to close up: if the
   axis skips it, two Februaries sit side by side and the reader sees a cadence
   that is not there. Fill the range so every month gets a slot. */
function fillMonths(data: { month: string; paid: number; forecast: number }[]) {
  if (data.length < 2) return data;
  const out: { month: string; paid: number; forecast: number }[] = [];
  const by = new Map(data.map((d) => [d.month, d]));
  const [y0, m0] = data[0].month.split('-').map(Number);
  const [y1, m1] = data[data.length - 1].month.split('-').map(Number);
  for (let y = y0, m = m0; y < y1 || (y === y1 && m <= m1); m === 12 ? ((y += 1), (m = 1)) : (m += 1)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(by.get(key) ?? { month: key, paid: 0, forecast: 0 });
  }
  return out;
}

export function CashColumns({
  data,
  height = 190,
  today,
}: {
  data: { month: string; paid: number; forecast: number }[];
  height?: number;
  today?: string;
}) {
  const { tip, show, hide } = useTooltip();
  const months = useMemo(() => fillMonths(data), [data]);
  if (!data.length) return <div className="empty">Nothing scheduled in this window.</div>;

  const pad = { top: 22, right: 6, bottom: 38, left: 46 };
  const w = 760;
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(...months.map((d) => d.paid + d.forecast), 1);
  const step = innerW / months.length;
  const barW = Math.min(34, step * 0.62);
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;

  const ticks = [0, max / 2, max];
  const currentMonth = today?.slice(0, 7);

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${w} ${height}`} role="img" aria-label="Disbursements by month, paid and forecast">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.left} x2={w - pad.right} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text className="axis-label" x={pad.left - 7} y={y(t) + 3.5} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {usdShort(t)}
            </text>
          </g>
        ))}
        {months.map((d, i) => {
          const cx = pad.left + step * i + step / 2;
          const x = cx - barW / 2;
          const year = d.month.slice(0, 4);
          const startsYear = i === 0 || months[i - 1].month.slice(0, 4) !== year;
          const total = d.paid + d.forecast;
          const paidH = (d.paid / max) * innerH;
          const fcH = (d.forecast / max) * innerH;
          const gap = d.paid > 0 && d.forecast > 0 ? 2 : 0;
          const isNow = currentMonth === d.month;
          return (
            <g
              key={d.month}
              onMouseMove={(e) =>
                show(e, (
                  <>
                    <div className="tooltip-title">{new Date(`${d.month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div>
                    <div className="tooltip-row"><span>Paid</span><span>{usd(d.paid)}</span></div>
                    <div className="tooltip-row"><span>Forecast</span><span>{usd(d.forecast)}</span></div>
                    <div className="tooltip-row"><span>Total</span><span>{usd(total)}</span></div>
                  </>
                ))
              }
              onMouseLeave={hide}
            >
              <rect x={cx - step / 2} y={pad.top} width={step} height={innerH} fill="transparent" />
              {d.paid > 0 && (
                <path
                  d={fcH > 0 ? `M${x},${y(0)} L${x},${y(d.paid)} L${x + barW},${y(d.paid)} L${x + barW},${y(0)} Z` : barPath(x, y(d.paid), barW, paidH)}
                  fill="var(--b450)"
                />
              )}
              {d.forecast > 0 && (
                <path d={barPath(x, y(total), barW, fcH - gap)} fill="var(--b250)" />
              )}
              <text className="axis-label" x={cx} y={height - 22} textAnchor="middle" style={isNow ? { fill: 'var(--ink)', fontWeight: 650 } : undefined}>
                {monthLabel(d.month)}
              </text>
              {startsYear && (
                <text className="axis-label" x={cx} y={height - 8} textAnchor="middle" style={{ fill: 'var(--ink-3)' }}>
                  {year}
                </text>
              )}
              {total > max * 0.14 && (
                <text className="value-label" x={cx} y={y(total) - 6} textAnchor="middle">
                  {usdShort(total)}
                </text>
              )}
            </g>
          );
        })}
        <line x1={pad.left} x2={w - pad.right} y1={y(0)} y2={y(0)} stroke="var(--axis)" strokeWidth={1} />
      </svg>
      <div style={{ marginTop: 8 }}>
        <Legend items={[{ label: 'Paid', color: 'var(--b450)' }, { label: 'Forecast', color: 'var(--b250)' }]} />
      </div>
      <Tooltip tip={tip} />
    </div>
  );
}

/* ------------------------------------------------------------------------
   Budget bullets: allocation is the track, committed and paid are fills.
   One row per programme — the comparison people actually want is
   "how much of my allocation have I promised, and how much has gone out".
   ------------------------------------------------------------------------ */
export function BudgetBullets({
  lines,
  onSelect,
}: {
  lines: { program_area: string; allocation: number; committed: number; paid: number }[];
  onSelect?: (area: string) => void;
}) {
  const { tip, show, hide } = useTooltip();
  const max = Math.max(...lines.map((l) => Math.max(l.allocation, l.committed)), 1);

  return (
    <div className="stack" style={{ gap: 11 }}>
      {lines.map((l) => {
        const over = l.committed > l.allocation;
        const trackPct = (l.allocation / max) * 100;
        const commPct = (l.committed / max) * 100;
        const paidPct = (l.paid / max) * 100;
        return (
          <div
            key={l.program_area}
            className="bullet"
            style={onSelect ? { cursor: 'pointer' } : undefined}
            onClick={() => onSelect?.(l.program_area)}
            onMouseMove={(e) =>
              show(e, (
                <>
                  <div className="tooltip-title">{l.program_area}</div>
                  <div className="tooltip-row"><span>Allocation</span><span>{usd(l.allocation)}</span></div>
                  <div className="tooltip-row"><span>Committed</span><span>{usd(l.committed)}</span></div>
                  <div className="tooltip-row"><span>Paid</span><span>{usd(l.paid)}</span></div>
                  <div className="tooltip-row"><span>{over ? 'Over by' : 'Uncommitted'}</span><span>{usd(Math.abs(l.allocation - l.committed))}</span></div>
                </>
              ))
            }
            onMouseLeave={hide}
          >
            <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 500 }}>{l.program_area}</span>
              <span style={{ fontSize: 12, color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
                {usdShort(l.committed)} <span style={{ color: 'var(--ink-3)' }}>of {usdShort(l.allocation)}</span>
              </span>
            </div>
            <div className="bullet-track">
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${trackPct}%`, background: 'var(--surface-3)', borderRadius: 3 }} />
              <div className={`bullet-fill committed${over ? ' bullet-over' : ''}`} style={{ width: `${commPct}%` }} />
              <div className="bullet-fill paid" style={{ width: `${paidPct}%` }} />
              {l.allocation > 0 && <div className="bullet-marker" style={{ left: `calc(${trackPct}% - 1px)` }} />}
            </div>
          </div>
        );
      })}
      <Legend
        items={[
          { label: 'Paid', color: 'var(--b450)' },
          { label: 'Committed', color: 'var(--b250)' },
          { label: 'Allocation', color: 'var(--ink)' },
        ]}
      />
      <Tooltip tip={tip} />
    </div>
  );
}

/* ------------------------------------------------------------------------
   Ranked horizontal bars — one series, so no legend, every bar named.
   ------------------------------------------------------------------------ */
export function RankedBars({
  data,
  format = usdShort,
  color = 'var(--b450)',
  max: maxOverride,
  onSelect,
}: {
  data: { name: string; value: number; sub?: string }[];
  format?: (n: number) => string;
  color?: string;
  max?: number;
  onSelect?: (name: string) => void;
}) {
  const { tip, show, hide } = useTooltip();
  const max = maxOverride ?? Math.max(...data.map((d) => d.value), 1);
  if (!data.length) return <div className="empty">No data.</div>;

  return (
    <div className="stack" style={{ gap: 9 }}>
      {data.map((d) => (
        <div
          key={d.name}
          onClick={() => onSelect?.(d.name)}
          style={onSelect ? { cursor: 'pointer' } : undefined}
          onMouseMove={(e) =>
            show(e, (
              <>
                <div className="tooltip-title">{d.name}</div>
                <div className="tooltip-row"><span>{d.sub ?? 'Value'}</span><span>{format(d.value)}</span></div>
              </>
            ))
          }
          onMouseLeave={hide}
        >
          <div className="row" style={{ justifyContent: 'space-between', gap: 10, marginBottom: 3 }}>
            <span style={{ fontSize: 12.5, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {d.name}
            </span>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
              {format(d.value)}
            </span>
          </div>
          <svg viewBox="0 0 100 6" preserveAspectRatio="none" style={{ height: 8, width: '100%', display: 'block' }}>
            <rect x={0} y={0} width={100} height={6} rx={2} fill="var(--surface-3)" />
            <path d={barPathH(0, 0, Math.max(0.6, (d.value / max) * 100), 6, 2)} fill={color} />
          </svg>
        </div>
      ))}
      <Tooltip tip={tip} />
    </div>
  );
}

/* ------------------------------------------------------------------------
   Pipeline by stage — an ordinal ramp, darkest at the end of the lifecycle.
   Steps start no lighter than blue-250 so every bar clears contrast.
   ------------------------------------------------------------------------ */
const ORDINAL = ['var(--b250)', 'var(--b350)', 'var(--b450)', 'var(--b550)', 'var(--b650)'];

export function StageBars({
  data,
  onSelect,
}: {
  data: { stage: string; label: string; n: number; amount: number }[];
  onSelect?: (stage: string) => void;
}) {
  const { tip, show, hide } = useTooltip();
  const max = Math.max(...data.map((d) => d.amount), 1);
  return (
    <div className="stack" style={{ gap: 9 }}>
      {data.map((d, i) => (
        <div
          key={d.stage}
          style={onSelect ? { cursor: 'pointer' } : undefined}
          onClick={() => onSelect?.(d.stage)}
          onMouseMove={(e) =>
            show(e, (
              <>
                <div className="tooltip-title">{d.label}</div>
                <div className="tooltip-row"><span>Grants</span><span>{num(d.n)}</span></div>
                <div className="tooltip-row"><span>Value</span><span>{usd(d.amount)}</span></div>
              </>
            ))
          }
          onMouseLeave={hide}
        >
          <div className="row" style={{ justifyContent: 'space-between', gap: 10, marginBottom: 3 }}>
            <span style={{ fontSize: 12.5 }}>
              {d.label} <span style={{ color: 'var(--ink-3)' }}>· {d.n}</span>
            </span>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
              {usdShort(d.amount)}
            </span>
          </div>
          <svg viewBox="0 0 100 6" preserveAspectRatio="none" style={{ height: 8, width: '100%', display: 'block' }}>
            <rect x={0} y={0} width={100} height={6} rx={2} fill="var(--surface-3)" />
            <path d={barPathH(0, 0, Math.max(0.6, (d.amount / max) * 100), 6, 2)} fill={ORDINAL[Math.min(i, ORDINAL.length - 1)]} />
          </svg>
        </div>
      ))}
      <Tooltip tip={tip} />
    </div>
  );
}

/* ------------------------------------------------------------------------
   Commitment vs disbursement over the year — the "are we paying on
   schedule" view. Two lines of the same measure, named at their ends.
   ------------------------------------------------------------------------ */
export function CumulativeLines({
  data,
  height = 180,
}: {
  data: { month: string; committed: number; paid: number }[];
  height?: number;
}) {
  const { tip, show, hide } = useTooltip();
  const pad = { top: 18, right: 72, bottom: 24, left: 48 };
  const w = 760;
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(...data.flatMap((d) => [d.committed, d.paid]), 1);
  const x = (i: number) => pad.left + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;

  const line = (key: 'committed' | 'paid') => data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d[key])}`).join(' ');
  const last = data[data.length - 1];
  if (!data.length) return <div className="empty">No data.</div>;

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${w} ${height}`} role="img" aria-label="Cumulative commitments and disbursements">
        {[0, max / 2, max].map((t, i) => (
          <g key={i}>
            <line x1={pad.left} x2={w - pad.right} y1={y(t)} y2={y(t)} stroke="var(--grid)" />
            <text className="axis-label" x={pad.left - 7} y={y(t) + 3.5} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {usdShort(t)}
            </text>
          </g>
        ))}
        <path d={line('committed')} fill="none" stroke="var(--b250)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <path d={line('paid')} fill="none" stroke="var(--b550)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => (
          <g key={d.month}>
            <rect
              x={x(i) - innerW / data.length / 2} y={pad.top} width={innerW / data.length} height={innerH} fill="transparent"
              onMouseMove={(e) =>
                show(e, (
                  <>
                    <div className="tooltip-title">{monthLabel(d.month)}</div>
                    <div className="tooltip-row"><span>Committed</span><span>{usd(d.committed)}</span></div>
                    <div className="tooltip-row"><span>Paid</span><span>{usd(d.paid)}</span></div>
                  </>
                ))
              }
              onMouseLeave={hide}
            />
            {i % Math.ceil(data.length / 6) === 0 && (
              <text className="axis-label" x={x(i)} y={height - 8} textAnchor="middle">{monthLabel(d.month)}</text>
            )}
          </g>
        ))}
        <circle cx={x(data.length - 1)} cy={y(last.committed)} r={3.5} fill="var(--b250)" stroke="var(--chart-surface)" strokeWidth={2} />
        <circle cx={x(data.length - 1)} cy={y(last.paid)} r={3.5} fill="var(--b550)" stroke="var(--chart-surface)" strokeWidth={2} />
        <text className="series-label" x={x(data.length - 1) + 9} y={y(last.committed) + 4}>Committed</text>
        <text className="series-label" x={x(data.length - 1) + 9} y={y(last.paid) + 4}>Paid</text>
        <line x1={pad.left} x2={w - pad.right} y1={y(0)} y2={y(0)} stroke="var(--axis)" />
      </svg>
      <Tooltip tip={tip} />
    </div>
  );
}
