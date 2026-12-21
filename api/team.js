import { q, json, UUID } from './_db.js';
import { staff, fail, hashPin } from './_auth.js';

const ADMIN = ['tecno_admin', 'novaera_admin'];
const ROLES = ['tecno_admin', 'novaera_admin', 'supervisor', 'door_operator', 'pos_operator', 'promoter_owner', 'promoter_staff', 'customer'];
const cleanIds = (v) => (Array.isArray(v) ? v.filter((x) => UUID.test(String(x || ''))) : []);

async function replaceScopes(userId, eventIds) {
  await q(`DELETE FROM user_event_scopes WHERE user_id = $1`, [userId]);
  for (const eid of cleanIds(eventIds)) {
    await q(`INSERT INTO user_event_scopes (user_id, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, eid]);
  }
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res, ADMIN);
      if (!p) return;
      const [users, orgs, events] = await Promise.all([
        q(`SELECT u.id, u.full_name, u.phone, u.email, u.status, u.created_at,
                  COALESCE((SELECT json_agg(json_build_object('role', ur.role, 'organization_id', ur.organization_id))
                            FROM user_roles ur WHERE ur.user_id = u.id), '[]') AS roles,
                  COALESCE((SELECT json_agg(s.event_id) FROM user_event_scopes s WHERE s.user_id = u.id), '[]') AS scopes
           FROM users u ORDER BY u.created_at DESC`),
        q(`SELECT id, kind, name, status FROM organizations ORDER BY name`),
        q(`SELECT id, name, slug, status, organization_id, starts_at FROM events ORDER BY starts_at DESC`),
      ]);
      return json(res, 200, { users, organizations: orgs, events });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, ADMIN);
    if (!p) return;
    const b = req.body || {};
    if (b.action === 'create' || b.action === 'upsert') {
      const fullName = String(b.full_name || '').trim();
      const phone = String(b.phone || '').trim();
      const email = b.email ? String(b.email).trim() : null;
      const pin = String(b.pin || '').trim();
      const role = String(b.role || '').trim();
      if (!fullName || !phone) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      if (!/^\+?[0-9 ]{9,20}$/.test(phone)) return json(res, 400, { error: 'invalid_phone', code: 'invalid_phone' });
      if (role && !ROLES.includes(role)) return json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
      let userId = b.user_id && UUID.test(String(b.user_id)) ? b.user_id : null;
      if (userId) {
        if (pin) {
          if (!/^[0-9]{4,8}$/.test(pin)) return json(res, 400, { error: 'invalid_pin', code: 'invalid_pin' });
          await q(`UPDATE users SET full_name = $2, phone = $3, email = $4, pin_hash = COALESCE($5, pin_hash), pin_fails = 0, pin_locked_until = NULL WHERE id = $1`,
            [userId, fullName, phone, email, pin ? hashPin(pin) : null]);
        } else {
          await q(`UPDATE users SET full_name = $2, phone = $3, email = $4 WHERE id = $1`, [userId, fullName, phone, email]);
        }
      } else {
        if (!/^[0-9]{4,8}$/.test(pin)) return json(res, 400, { error: 'invalid_pin', code: 'invalid_pin' });
        const r = await q(
          `INSERT INTO users (full_name, phone, email, pin_hash) VALUES ($1, $2, $3, $4) RETURNING id`,
          [fullName, phone, email, hashPin(pin)]
        );
        userId = r[0].id;
      }
      if (role && role !== 'customer') {
        const orgId = b.organization_id && UUID.test(String(b.organization_id)) ? b.organization_id : null;
        await q(
          `INSERT INTO user_roles (user_id, organization_id, role)
           SELECT $1::uuid, $2::uuid, $3
           WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = $1::uuid AND role = $3 AND COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid))`,
          [userId, orgId, role]
        );
      }
      if (Array.isArray(b.event_ids)) await replaceScopes(userId, b.event_ids);
      return json(res, 200, { user_id: userId });
    }
    if (b.action === 'set_pin') {
      if (!UUID.test(String(b.user_id || '')) || !/^[0-9]{4,8}$/.test(String(b.pin || '')))
        return json(res, 400, { error: 'invalid_pin', code: 'invalid_pin' });
      const r = await q(`UPDATE users SET pin_hash = $2, pin_fails = 0, pin_locked_until = NULL WHERE id = $1 RETURNING id`, [b.user_id, hashPin(String(b.pin))]);
      if (!r.length) return json(res, 404, { error: 'user_not_found', code: 'user_not_found' });
      return json(res, 200, { ok: true });
    }
    if (b.action === 'set_status') {
      if (!UUID.test(String(b.user_id || '')) || !['active', 'suspended'].includes(b.status))
        return json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
      const r = await q(`UPDATE users SET status = $2 WHERE id = $1 RETURNING id`, [b.user_id, b.status]);
      if (!r.length) return json(res, 404, { error: 'user_not_found', code: 'user_not_found' });
      return json(res, 200, { ok: true });
    }
    if (b.action === 'set_scopes') {
      if (!UUID.test(String(b.user_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
      await replaceScopes(b.user_id, b.event_ids);
      return json(res, 200, { ok: true });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
