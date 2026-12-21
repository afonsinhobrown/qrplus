import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const ADMIN = ['tecno_admin', 'novaera_admin', 'supervisor'];
const KINDS = ['promoter', 'field_operator', 'platform_owner'];
const allowed = async (p, eventId) => {
  const r = await q(`SELECT user_event_allowed($1::uuid, $2::uuid) AS ok`, [p.uid, eventId]);
  return !!(r[0] && r[0].ok);
};

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res, ADMIN);
      if (!p) return;
      const eventId = String(req.query.event_id || '');
      if (!UUID.test(eventId)) return json(res, 400, { error: 'Pedido invalido' });
      if (!(await allowed(p, eventId))) return json(res, 403, { error: 'Sem permissao' });
      const [payouts, balances, debt] = await Promise.all([
        q(`SELECT p.id, p.event_id, p.beneficiary_org_id, o.name AS beneficiary_name, p.beneficiary_kind,
                  p.amount::float8 AS amount, p.status, p.paysuite_payout_id, p.approved_at, p.paid_at, p.created_at
           FROM payouts p JOIN organizations o ON o.id = p.beneficiary_org_id
           WHERE p.event_id = $1 ORDER BY p.created_at DESC`, [eventId]),
        q(`SELECT kind, COALESCE(sum(balance), 0)::float8 AS balance FROM v_account_balances
           WHERE event_id = $1 GROUP BY kind ORDER BY kind`, [eventId]),
        q(`SELECT COALESCE(open_debt, 0)::float8 AS open_debt, COALESCE(open_items, 0)::int AS open_items
           FROM v_event_open_debt WHERE event_id = $1`, [eventId]),
      ]);
      return json(res, 200, {
        payouts, balances,
        debt: debt[0] || { open_debt: 0, open_items: 0 },
        blocked: await q(`SELECT payout_blocked_by_debt($1::uuid, 'promoter') AS promoter,
                                 payout_blocked_by_debt($1::uuid, 'field_operator') AS field_operator,
                                 payout_blocked_by_debt($1::uuid, 'platform_owner') AS platform_owner`, [eventId])
          .then((r) => r[0]),
      });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, ADMIN);
    if (!p) return;
    const b = req.body || {};
    if (!UUID.test(String(b.event_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    if (!(await allowed(p, b.event_id))) return json(res, 403, { error: 'Sem permissao' });
    if (b.action === 'create') {
      const kind = String(b.beneficiary_kind || '');
      const amount = Number(b.amount);
      if (!KINDS.includes(kind) || !UUID.test(String(b.beneficiary_org_id || '')) || !(amount > 0))
        return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const r = await q(
        `INSERT INTO payouts (event_id, beneficiary_org_id, beneficiary_kind, amount, status)
         VALUES ($1::uuid, $2::uuid, $3, $4::numeric, 'pending') RETURNING id, status, amount::float8 AS amount`,
        [b.event_id, b.beneficiary_org_id, kind, amount]
      );
      await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, 'payout_create', 'payouts', $2, $3::jsonb)`,
        [p.uid, r[0].id, JSON.stringify({ event_id: b.event_id, kind, amount })]);
      return json(res, 200, { payout: r[0] });
    }
    if (!UUID.test(String(b.id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    if (b.action === 'approve') {
      const r = await q(
        `UPDATE payouts SET status = 'approved', approved_by = $2::uuid, approved_at = now()
         WHERE id = $1 AND event_id = $3 AND status = 'pending' RETURNING id, status, amount::float8 AS amount`,
        [b.id, p.uid, b.event_id]
      );
      if (!r.length) return json(res, 409, { error: 'Payout nao esta pendente', code: 'invalid_action' });
      await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, 'payout_approve', 'payouts', $2, $3::jsonb)`,
        [p.uid, b.id, JSON.stringify(r[0])]);
      return json(res, 200, { payout: r[0] });
    }
    if (b.action === 'fail') {
      await q(`UPDATE payouts SET status = 'failed' WHERE id = $1 AND event_id = $2 AND status IN ('pending','approved')`, [b.id, b.event_id]);
      return json(res, 200, { ok: true });
    }
    if (b.action === 'mark_paid') {
      if (!b.paysuite_payout_id) return json(res, 400, { error: 'PaySuite pendente: indica a referencia do payout.', code: 'missing_fields' });
      const r = await q(
        `UPDATE payouts SET status = 'paid', paid_at = now(), paysuite_payout_id = $3
         WHERE id = $1 AND event_id = $2 AND status = 'approved' RETURNING id, status`,
        [b.id, b.event_id, String(b.paysuite_payout_id)]
      );
      if (!r.length) return json(res, 409, { error: 'Payout nao esta aprovado', code: 'invalid_action' });
      return json(res, 200, { payout: r[0] });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
