import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { date, relativeDays, usd } from '../lib/format';
import type { Finding } from '../lib/types';
import { Badge, Btn, Confirm, SeverityBadge } from './ui';
import { IconCheck, IconClock } from './icons';

/**
 * One finding, with the two things the grants manager can do about it:
 * go and fix it, or accept the risk in writing.
 */
export function FindingRow({ f, compact }: { f: Finding; compact?: boolean }) {
  const [waiving, setWaiving] = useState(false);

  const target =
    f.grantId || f.affects[0]?.grantId
      ? `/grants/${f.grantId ?? f.affects[0].grantId}`
      : f.entityType === 'organization'
      ? `/grantees/${f.entityId}`
      : f.entityType === 'budget'
      ? '/budget'
      : f.entityType === 'application'
      /* round=all because the application this is about has usually been
         decided, and the queue defaults to the open rounds. */
      ? `/inbound?round=all&app=${f.entityId}`
      : f.entityType === 'inbound'
      ? '/inbound'
      : f.entityType === 'employee_gift' || f.entityType === 'employee_giving'
      ? '/giving'
      : f.entityType === 'public_benefit'
      ? '/public-benefit'
      : null;

  return (
    <div className={`finding${f.waived ? ' waived' : ''}`}>
      <div className={`finding-rail ${f.severity}`} aria-hidden />
      <div className="finding-main">
        <div className="finding-title">
          {f.title}
          {f.waived && (
            <Badge tone="plain">
              <IconCheck size={11} /> Risk accepted
            </Badge>
          )}
        </div>
        <div className="finding-detail">{f.detail}</div>
        {!compact && f.remedy && <div className="finding-remedy">{f.remedy}</div>}
        {f.waived && f.waiveReason && (
          <div className="finding-remedy">
            <strong>{f.waivedBy}:</strong> {f.waiveReason}
          </div>
        )}
        <div className="finding-meta">
          {!compact && <SeverityBadge severity={f.severity} />}
          <code style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>{f.code}</code>
          {f.affects.map((a) => (
            <Link key={a.grantId} to={`/grants/${a.grantId}`} style={{ fontSize: 11.5 }}>
              {a.grantNumber}
            </Link>
          ))}
          {f.orgName && !f.affects.length && (
            <Link to={`/grantees/${f.orgId}`} style={{ fontSize: 11.5 }}>
              {f.orgName}
            </Link>
          )}
          {f.dueDate && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <IconClock size={11} /> {date(f.dueDate)}
            </span>
          )}
          {f.amount != null && f.amount > 0 && <span>{usd(f.amount)}</span>}
        </div>
      </div>
      {!compact && (
        <div className="finding-actions">
          {target && (
            <Link to={target}>
              <Btn size="sm">Open</Btn>
            </Link>
          )}
          {!f.waived ? (
            <Btn size="sm" variant="ghost" onClick={() => setWaiving(true)}>
              Accept risk
            </Btn>
          ) : (
            <Btn
              size="sm"
              variant="ghost"
              onClick={() =>
                api.del('/compliance/waive', { code: f.code, entityType: f.entityType, entityId: f.entityId })
              }
            >
              Re-open
            </Btn>
          )}
        </div>
      )}
      {waiving && (
        <Confirm
          title="Accept this risk"
          sub={f.title}
          confirmLabel="Record and dismiss"
          requireReason
          reasonLabel="Rationale for the audit file"
          onConfirm={(reason) =>
            api.post('/compliance/waive', {
              code: f.code,
              entityType: f.entityType,
              entityId: f.entityId,
              grantId: f.grantId ?? f.affects[0]?.grantId ?? null,
              reason,
            })
          }
          onClose={() => setWaiving(false)}
        >
          <div className="callout warn">
            <div>
              This does not fix the problem — it records that you looked at it and decided to proceed anyway.
              Your name, the time and this rationale go into the audit trail, and the finding stays visible on
              the grant marked as accepted.
            </div>
          </div>
        </Confirm>
      )}
    </div>
  );
}

export function FindingList({ findings, compact }: { findings: Finding[]; compact?: boolean }) {
  if (!findings.length) {
    return (
      <div className="empty">
        <strong>Nothing outstanding</strong>
        Every rule passes against this selection.
      </div>
    );
  }
  return (
    <div>
      {findings.map((f) => (
        <FindingRow key={f.id} f={f} compact={compact} />
      ))}
    </div>
  );
}
