import { q } from './_db.js';

export const ADMIN_ROLES = ['tecno_admin', 'novaera_admin', 'supervisor'];
export const isAdmin = (p) => p.roles.some((r) => ADMIN_ROLES.includes(r));

export async function promoterOrgIds(p) {
  if (!p.roles.some((r) => r === 'promoter_owner' || r === 'promoter_staff')) return [];
  const r = await q(
    `SELECT DISTINCT organization_id FROM user_roles
     WHERE user_id = $1 AND organization_id IS NOT NULL AND role IN ('promoter_owner','promoter_staff')`,
    [p.uid]
  );
  return r.map((x) => x.organization_id);
}

export async function canAccessEvent(p, eventId) {
  if (isAdmin(p)) {
    const r = await q(`SELECT user_event_allowed($1::uuid, $2::uuid) AS ok`, [p.uid, eventId]);
    return !!(r[0] && r[0].ok);
  }
  const orgs = await promoterOrgIds(p);
  if (!orgs.length) return false;
  const r = await q(`SELECT 1 FROM events WHERE id = $1 AND organization_id = ANY($2::uuid[])`, [eventId, orgs]);
  return r.length > 0;
}

export async function accessibleEventIds(p, filterEventId) {
  if (filterEventId) return (await canAccessEvent(p, filterEventId)) ? [filterEventId] : [];
  if (isAdmin(p)) {
    const r = await q(`SELECT id FROM events WHERE user_event_allowed($1::uuid, id) ORDER BY starts_at DESC`, [p.uid]);
    return r.map((x) => x.id);
  }
  const orgs = await promoterOrgIds(p);
  if (!orgs.length) return [];
  const r = await q(`SELECT id FROM events WHERE organization_id = ANY($1::uuid[]) ORDER BY starts_at DESC`, [orgs]);
  return r.map((x) => x.id);
}
