import { insert, now } from '../db.js';

/**
 * Append to the audit trail. Called by every mutating route.
 * `detail` is stored as JSON so a reviewer can see exactly which fields moved.
 */
export function log({ actor = 'system', entityType, entityId, grantId = null, action, summary, detail = null }) {
  insert('activity_log', {
    at: now(),
    actor,
    entity_type: entityType,
    entity_id: entityId ?? null,
    grant_id: grantId,
    action,
    summary,
    detail: detail ? JSON.stringify(detail) : null,
  });
}

/** Diff two shallow objects, returning only keys whose value actually changed. */
export function diff(before, after) {
  const out = {};
  for (const k of Object.keys(after)) {
    const b = before?.[k];
    const a = after[k];
    if (a === undefined) continue;
    const bn = b === null ? null : b;
    const an = a === null ? null : a;
    if (String(bn) !== String(an)) out[k] = { from: bn, to: an };
  }
  return out;
}

export const actorOf = (req) => req.get('x-actor') || req.body?.actor || 'Jordan Reyes';
