import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const ADMIN = ['tecno_admin', 'novaera_admin', 'supervisor'];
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
      const refunds = await q(
        `SELECT r.id, r.kind, r.order_id, r.card_id, r.amount::float8 AS amount, r.fee_retained::float8 AS fee_retained,
                r.status, r.reason, r.requested_at, r.processed_at, r.paysuite_ref,
                o.buyer_email, o.buyer_phone, o.invoice_number, o.total_paid::float8 AS order_total, c.card_number
         FROM refunds r
         LEFT JOIN orders o ON o.id = r.order_id
         LEFT JOIN cards c ON c.id = r.card_id
         WHERE COALESCE(o.event_id, c.event_id) = $1
         ORDER BY r.requested_at DESC`,
        [eventId]
      );
      return json(res, 200, { refunds });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, ADMIN);
    if (!p) return;
    const b = req.body || {};
    if (!UUID.test(String(b.event_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    if (!(await allowed(p, b.event_id))) return json(res, 403, { error: 'Sem permissao' });
    if (b.action === 'event_cancel' || b.action === 'event_postpone') {
      const mode = b.action === 'event_cancel' ? 'cancel' : 'postpone';
      const r = await q(`SELECT request_event_refunds($1::uuid, $2, $3, $4::uuid) AS n`,
        [b.event_id, mode, String(b.reason || ''), p.uid]);
      await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, $2, 'events', $3, $4::jsonb)`,
        [p.uid, 'event_' + mode, b.event_id, JSON.stringify({ refunds_created: r[0].n, reason: b.reason || '' })]);
      return json(res, 200, { created: r[0].n });
    }
    if (b.action === 'card_refund') {
      if (!b.card_number) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const r = await q(`SELECT request_card_refund($1::uuid, $2, $3::uuid, $4) AS id`,
        [b.event_id, String(b.card_number), p.uid, b.reason || null]);
      return json(res, 200, { refund_id: r[0].id });
    }
    if (!UUID.test(String(b.refund_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    const ev = await q(
      `SELECT COALESCE(o.event_id, c.event_id) AS event_id FROM refunds r
       LEFT JOIN orders o ON o.id = r.order_id LEFT JOIN cards c ON c.id = r.card_id WHERE r.id = $1`,
      [b.refund_id]
    );
    if (!ev.length) return json(res, 404, { error: 'refund_not_found', code: 'refund_not_found' });
    if (ev[0].event_id !== b.event_id) return json(res, 403, { error: 'Sem permissao' });
    if (b.action === 'approve') {
      await q(`SELECT approve_refund($1::uuid, $2::uuid)`, [b.refund_id, p.uid]);
      return json(res, 200, { ok: true });
    }
    if (b.action === 'reject') {
      const r = await q(`UPDATE refunds SET status = 'rejected', processed_at = now() WHERE id = $1 AND status = 'requested' RETURNING id`, [b.refund_id]);
      if (!r.length) return json(res, 409, { error: 'Reembolso nao esta pendente', code: 'refund_not_requested' });
      return json(res, 200, { ok: true });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
