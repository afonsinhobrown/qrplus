import { randomBytes } from 'node:crypto';
import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const ADMIN = ['tecno_admin', 'novaera_admin'];
const STATUSES = ['draft', 'pending_review', 'published', 'live', 'closed', 'cancelled', 'postponed'];
const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'evento';
const isPromoter = (p) => p.roles.some((r) => r === 'promoter_owner' || r === 'promoter_staff') &&
  !p.roles.some((r) => ADMIN.includes(r) || r === 'supervisor');

async function promoterOrgs(userId) {
  const r = await q(`SELECT DISTINCT organization_id FROM user_roles WHERE user_id = $1 AND organization_id IS NOT NULL AND role IN ('promoter_owner','promoter_staff')`, [userId]);
  return r.map((x) => x.organization_id);
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res);
      if (!p) return;
      let orgIds = null;
      if (isPromoter(p)) orgIds = await promoterOrgs(p.uid);
      const events = await q(
        `SELECT e.id, e.name, e.slug, e.description, e.venue, e.city, e.starts_at, e.ends_at, e.capacity,
                e.organizer_kind, e.novaera_service_fee_pct::float8 AS novaera_service_fee_pct, e.status,
                e.organization_id, o.name AS organization_name, o.kind AS organization_kind,
                COALESCE((SELECT json_agg(json_build_object('id', tt.id, 'name', tt.name, 'list_price', tt.list_price::float8,
                    'quantity', tt.quantity, 'lot_order', tt.lot_order, 'status', tt.status, 'is_complimentary', tt.is_complimentary)
                    ORDER BY tt.lot_order, tt.list_price) FROM ticket_types tt WHERE tt.event_id = e.id), '[]') AS ticket_types
         FROM events e JOIN organizations o ON o.id = e.organization_id
         WHERE ($1::uuid[] IS NULL OR e.organization_id = ANY($1::uuid[]))
           AND user_event_allowed($2::uuid, e.id)
         ORDER BY e.starts_at DESC`,
        [orgIds, p.uid]
      );
      return json(res, 200, { events });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res);
    if (!p) return;
    const canManage = p.roles.some((r) => ADMIN.includes(r) || r === 'promoter_owner');
    if (!canManage) return json(res, 403, { error: 'Sem permissao' });
    const b = req.body || {};
    const myOrgs = isPromoter(p) ? await promoterOrgs(p.uid) : null;

    if (b.action === 'create') {
      const name = String(b.name || '').trim();
      const startsAt = b.starts_at;
      const capacity = Math.floor(Number(b.capacity || 0));
      const orgId = String(b.organization_id || (myOrgs && myOrgs[0]) || '');
      if (!name || !startsAt || !(capacity > 0) || !UUID.test(orgId)) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      if (myOrgs && !myOrgs.includes(orgId)) return json(res, 403, { error: 'Sem permissao' });
      const org = await q(`SELECT id, kind, status, plan_code, plan_status, trial_events_used FROM organizations WHERE id = $1`, [orgId]);
      if (!org.length) return json(res, 400, { error: 'Pedido invalido' });
      if (myOrgs) {
        if (org[0].status !== 'approved') return json(res, 403, { error: 'org_not_approved', code: 'org_not_approved' });
        if (b.accept_organizer_declaration !== true) return json(res, 400, { error: 'declaration_required', code: 'declaration_required' });
        if (org[0].plan_status === 'trial') {
          if ((org[0].trial_events_used || 0) >= 1) return json(res, 402, { error: 'trial_exhausted', code: 'trial_exhausted' });
        } else if (org[0].plan_status !== 'active') {
          return json(res, 402, { error: 'plan_required', code: 'plan_required' });
        }
      }
      const kind = b.organizer_kind === 'novaera_own' && org[0].kind === 'field_operator' ? 'novaera_own' : (org[0].kind === 'field_operator' && !myOrgs ? 'novaera_own' : 'third_party');
      const feePct = kind === 'third_party' && b.novaera_service_fee_pct != null && b.novaera_service_fee_pct !== ''
        ? Number(b.novaera_service_fee_pct) : null;
      let status = STATUSES.includes(b.status) ? b.status : 'draft';
      if (myOrgs && ['published', 'live'].includes(status)) status = 'pending_review';
      const baseSlug = String(b.slug || '').trim() ? slugify(b.slug) : slugify(name) + '-' + randomBytes(2).toString('hex');
      const r = await q(
        `INSERT INTO events (organization_id, name, slug, description, venue, city, starts_at, ends_at, capacity,
           organizer_kind, novaera_service_fee_pct, status, created_by, organizer_declaration_at, organizer_declaration_by)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9, $10, $11, $12, $13::uuid, now(), $13::uuid)
         RETURNING id, name, slug, status`,
        [orgId, name, baseSlug, b.description || null, b.venue || null, b.city || null, startsAt, b.ends_at || null,
         capacity, kind, feePct, status, p.uid]
      );
      if (myOrgs && org[0].plan_status === 'trial') {
        await q(`UPDATE organizations SET trial_events_used = trial_events_used + 1 WHERE id = $1`, [orgId]);
      }
      await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, 'event_create', 'events', $2, $3::jsonb)`,
        [p.uid, r[0].id, JSON.stringify(r[0])]);
      return json(res, 200, { event: r[0] });
    }
    if (!UUID.test(String(b.id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    const cur = await q(`SELECT e.*, o.kind AS org_kind FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id = $1`, [b.id]);
    if (!cur.length) return json(res, 404, { error: 'event_not_found', code: 'event_not_found' });
    if (myOrgs && !myOrgs.includes(cur[0].organization_id)) return json(res, 403, { error: 'Sem permissao' });
    if (!(await q(`SELECT user_event_allowed($1::uuid,$2::uuid) AS ok`, [p.uid, b.id]))[0].ok) return json(res, 403, { error: 'Sem permissao' });
    if (b.action === 'update') {
      let status = STATUSES.includes(b.status) ? b.status : cur[0].status;
      if (myOrgs && ['published', 'live'].includes(status)) status = 'pending_review';
      const r = await q(
        `UPDATE events SET name = COALESCE($2, name), description = COALESCE($3, description), venue = COALESCE($4, venue),
           city = COALESCE($5, city), starts_at = COALESCE($6::timestamptz, starts_at), ends_at = $7::timestamptz,
           capacity = COALESCE($8, capacity), novaera_service_fee_pct = $9, status = $10
         WHERE id = $1 RETURNING id, name, slug, status, starts_at, ends_at, capacity, venue, city, description`,
        [b.id, b.name || null, b.description ?? null, b.venue ?? null, b.city ?? null, b.starts_at || null, b.ends_at || null,
         b.capacity ? Math.floor(Number(b.capacity)) : null,
         b.novaera_service_fee_pct != null && b.novaera_service_fee_pct !== '' ? Number(b.novaera_service_fee_pct) : cur[0].novaera_service_fee_pct,
         status]
      );
      return json(res, 200, { event: r[0] });
    }
    if (b.action === 'set_status') {
      let status = String(b.status || '');
      if (!STATUSES.includes(status)) return json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
      if (myOrgs && ['published', 'live'].includes(status)) return json(res, 403, { error: 'Sem permissao' });
      if (['cancelled', 'postponed'].includes(status)) return json(res, 400, { error: 'Usa a area de reembolsos para cancelar ou adiar.', code: 'invalid_action' });
      const r = await q(`UPDATE events SET status = $2, updated_at = now() WHERE id = $1 RETURNING id, status`, [b.id, status]);
      return json(res, 200, { event: r[0] });
    }
    if (b.action === 'add_ticket_type') {
      const name = String(b.name || '').trim();
      const price = Number(b.list_price), qty = Math.floor(Number(b.quantity));
      if (!name || !(price >= 0) || !(qty > 0)) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const r = await q(
        `INSERT INTO ticket_types (event_id, name, list_price, quantity, max_per_order, lot_order)
         VALUES ($1::uuid, $2, $3::numeric, $4, $5, $6)
         RETURNING id, name, list_price::float8 AS list_price, quantity, max_per_order, lot_order, status`,
        [b.id, name, price, qty, b.max_per_order ? Math.floor(Number(b.max_per_order)) : 10, b.lot_order ? Math.floor(Number(b.lot_order)) : 1]
      );
      return json(res, 200, { ticket_type: r[0] });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
