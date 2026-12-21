import { q, json, UUID } from './_db.js';
import { staff, fail, hashPin } from './_auth.js';
import { TERMS_VERSION } from './_plans.js';

const ADMIN = ['tecno_admin', 'novaera_admin', 'supervisor'];

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res, ADMIN);
      if (!p) return;
      const status = ['pending', 'approved', 'suspended', 'rejected'].includes(req.query.status) ? req.query.status : null;
      const rows = await q(
        `SELECT o.id, o.kind, o.name, o.nuit, o.legal_rep_name, o.legal_rep_doc, o.payout_account,
                o.contact_phone, o.contact_email, o.status, o.approved_at, o.created_at,
                o.plan_code, o.plan_status, o.trial_events_used, o.terms_accepted_at, o.terms_version,
                sp.name AS plan_name, sp.monthly_price_mzn::float8 AS monthly_price_mzn,
                (SELECT u.full_name FROM users u JOIN user_roles ur ON ur.user_id = u.id
                  WHERE ur.organization_id = o.id AND ur.role = 'promoter_owner' ORDER BY ur.created_at LIMIT 1) AS owner_name,
                (SELECT u.phone FROM users u JOIN user_roles ur ON ur.user_id = u.id
                  WHERE ur.organization_id = o.id AND ur.role = 'promoter_owner' ORDER BY ur.created_at LIMIT 1) AS owner_phone
         FROM organizations o
         LEFT JOIN subscription_plans sp ON sp.code = o.plan_code
         WHERE o.kind = 'promoter' AND ($1::text IS NULL OR o.status = $1)
         ORDER BY (o.status = 'pending') DESC, o.created_at DESC`,
        [status]
      );
      return json(res, 200, { organizations: rows });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const b = req.body || {};
    if (b.action === 'register') {
      const name = String(b.name || '').trim();
      const nuit = String(b.nuit || '').trim();
      const repName = String(b.legal_rep_name || '').trim();
      const repDoc = String(b.legal_rep_doc || '').trim();
      const payout = String(b.payout_account || '').trim();
      const ownerName = String(b.owner_name || '').trim();
      const ownerPhone = String(b.owner_phone || '').trim();
      const pin = String(b.owner_pin || b.pin || '').trim();
      if (!name || !nuit || !repName || !repDoc || !payout || !ownerName || !ownerPhone || !pin)
        return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      if (!/^\+?[0-9 ]{9,20}$/.test(ownerPhone)) return json(res, 400, { error: 'invalid_phone', code: 'invalid_phone' });
      if (!/^[0-9]{4,8}$/.test(pin)) return json(res, 400, { error: 'invalid_pin', code: 'invalid_pin' });
      if (b.accept_terms !== true) return json(res, 400, { error: 'terms_required', code: 'terms_required' });
      const exists = await q(`SELECT id FROM users WHERE phone = $1`, [ownerPhone]);
      if (exists.length) return json(res, 409, { error: 'Ja existe um utilizador com este telemovel', code: 'duplicate key' });
      const r = await q(
        `WITH o AS (
           INSERT INTO organizations (kind, name, nuit, legal_rep_name, legal_rep_doc, payout_account, contact_phone, contact_email, status,
             plan_code, plan_status, trial_events_used, terms_accepted_at, terms_version)
           VALUES ('promoter', $1, $2, $3, $4, $5, $6, $7, 'pending', 'trial', 'trial', 0, now(), $11) RETURNING id
         ), u AS (
           INSERT INTO users (full_name, phone, email, pin_hash) VALUES ($8, $9, $7, $10) RETURNING id
         ), r AS (
           INSERT INTO user_roles (user_id, organization_id, role) SELECT u.id, o.id, 'promoter_owner' FROM u, o RETURNING id
         )
         SELECT (SELECT id FROM o) AS org_id, (SELECT id FROM u) AS user_id`,
        [name, nuit, repName, repDoc, payout, String(b.contact_phone || ownerPhone).trim(), b.contact_email ? String(b.contact_email).trim() : null,
         ownerName, ownerPhone, hashPin(pin), TERMS_VERSION]
      );
      return json(res, 201, { organization_id: r[0].org_id, status: 'pending', plan_code: 'trial', trial_event_limit: 1 });
    }
    const p = staff(req, res, ADMIN);
    if (!p) return;
    if (!UUID.test(String(b.org_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    const map = { approve: 'approved', reject: 'rejected', suspend: 'suspended' };
    const status = map[b.action];
    if (!status) return json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
    const r = await q(
      `UPDATE organizations SET status = $2,
         approved_by = CASE WHEN $2 = 'approved' THEN $3::uuid ELSE approved_by END,
         approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE approved_at END
       WHERE id = $1 AND kind = 'promoter' RETURNING id, name, status`,
      [b.org_id, status, p.uid]
    );
    if (!r.length) return json(res, 404, { error: 'promoter_not_found', code: 'promoter_not_found' });
    await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, $2, 'organizations', $3, $4::jsonb)`,
      [p.uid, 'promoter_' + b.action, b.org_id, JSON.stringify(r[0])]);
    json(res, 200, { organization: r[0] });
  } catch (e) { fail(res, e); }
}
