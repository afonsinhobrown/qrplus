import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const ADMIN = ['tecno_admin', 'novaera_admin', 'supervisor'];
const KINDS = ['early_bird', 'package', 'code', 'topup_bonus'];
const STATUSES = ['draft', 'active', 'paused', 'suspended', 'expired'];
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const allowed = async (p, eventId) => {
  const r = await q(`SELECT user_event_allowed($1::uuid, $2::uuid) AS ok`, [p.uid, eventId]);
  return !!(r[0] && r[0].ok);
};

async function simulatePromo(b) {
  const kind = String(b.kind || 'code');
  const discountType = b.discount_type === 'fixed' ? 'fixed' : 'percent';
  const discountValue = Number(b.discount_value || 0);
  const topupBonus = Number(b.topup_bonus_value || 0);
  const tt = await q(`SELECT id, name, list_price::float8 AS list_price FROM ticket_types WHERE event_id = $1 ORDER BY lot_order, list_price`, [b.event_id]);
  const map = new Map(tt.map((t) => [t.id, t]));
  if (kind === 'topup_bonus') {
    return { allowed: topupBonus >= 0, message: topupBonus >= 0 ? 'Bonus de recarga valido.' : 'Bonus invalido.',
      totals: { list_total: 0, discount_total: 0, paid_total: 0, customer_fee_total: 0, total_collected: 0, promoter_net_total: 0, topup_bonus: topupBonus }, items: [] };
  }
  let items = Array.isArray(b.items) ? b.items.filter((i) => i && UUID.test(String(i.ticket_type_id || ''))) : [];
  if (!items.length) items = tt.map((t) => ({ ticket_type_id: t.id, quantity: 1 }));
  const unitList = [], unitPaid = [], out = [];
  let listTotal = 0, paidTotal = 0;
  for (const it of items) {
    const t = map.get(it.ticket_type_id);
    if (!t) continue;
    const qty = Math.max(1, Math.min(1000, Math.floor(Number(it.quantity || 1))));
    listTotal += t.list_price * qty;
  }
  for (const it of items) {
    const t = map.get(it.ticket_type_id);
    if (!t) continue;
    const qty = Math.max(1, Math.min(1000, Math.floor(Number(it.quantity || 1))));
    let d = 0;
    if (discountType === 'percent') d = t.list_price * Math.min(100, Math.max(0, discountValue)) / 100;
    else if (kind === 'package') d = listTotal > 0 ? Math.min(t.list_price, t.list_price * Math.min(discountValue, listTotal) / listTotal) : 0;
    else d = Math.min(t.list_price, Math.max(0, discountValue));
    const paid = Math.max(0, r2(t.list_price - d));
    for (let k = 0; k < qty; k++) { unitList.push(t.list_price); unitPaid.push(paid); }
    paidTotal += paid * qty;
    out.push({ ticket_type_id: t.id, ticket_type: t.name, quantity: qty, list_price: t.list_price, price_paid: paid });
  }
  if (!unitList.length) return { allowed: false, message: 'Sem bilhetes para simular.', totals: null, items: [] };
  const fees = await q(
    `SELECT t.idx::int AS idx, f.platform_fee::float8 AS platform_fee, f.customer_fee::float8 AS customer_fee,
            f.novaera_fee::float8 AS novaera_fee, f.promoter_net::float8 AS promoter_net
     FROM unnest($2::numeric[], $3::numeric[]) WITH ORDINALITY AS t(lp, pp, idx),
          LATERAL compute_ticket_fees($1::uuid, t.lp, t.pp, false) f
     ORDER BY t.idx`,
    [b.event_id, unitList, unitPaid]
  );
  const neg = fees.find((f) => f.promoter_net < 0);
  const sums = fees.reduce((a, f) => ({
    platform: a.platform + f.platform_fee, customer: a.customer + f.customer_fee,
    novaera: a.novaera + f.novaera_fee, net: a.net + f.promoter_net,
  }), { platform: 0, customer: 0, novaera: 0, net: 0 });
  const totals = {
    list_total: r2(listTotal), discount_total: r2(listTotal - paidTotal), paid_total: r2(paidTotal),
    customer_fee_total: r2(sums.customer), novaera_fee_total: r2(sums.novaera), platform_fee_total: r2(sums.platform),
    promoter_net_total: r2(sums.net), total_collected: r2(paidTotal + sums.customer),
  };
  return {
    allowed: !neg,
    message: neg ? 'Promocao bloqueada: o promotor ficaria com saldo negativo.' : 'Promocao permitida.',
    totals, items: out,
  };
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res, ADMIN);
      if (!p) return;
      const eventId = String(req.query.event_id || '');
      if (!UUID.test(eventId)) return json(res, 400, { error: 'Pedido invalido' });
      if (!(await allowed(p, eventId))) return json(res, 403, { error: 'Sem permissao' });
      const rows = await q(
        `SELECT p.id, p.name, p.kind, p.code, p.discount_type, p.discount_value::float8 AS discount_value,
                p.topup_bonus_value::float8 AS topup_bonus_value, p.max_uses, p.used_count, p.valid_from, p.valid_to,
                p.status, p.simulation, p.created_at,
                COALESCE(json_agg(json_build_object('ticket_type_id', pi.ticket_type_id, 'ticket_type', tt.name,
                  'quantity', pi.quantity, 'topup_credit', pi.topup_credit::float8))
                  FILTER (WHERE pi.id IS NOT NULL), '[]') AS items
         FROM promotions p
         LEFT JOIN promotion_items pi ON pi.promotion_id = p.id
         LEFT JOIN ticket_types tt ON tt.id = pi.ticket_type_id
         WHERE p.event_id = $1 GROUP BY p.id ORDER BY p.created_at DESC`,
        [eventId]
      );
      return json(res, 200, { promotions: rows });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, ADMIN);
    if (!p) return;
    const b = req.body || {};
    if (!UUID.test(String(b.event_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
    if (!(await allowed(p, b.event_id))) return json(res, 403, { error: 'Sem permissao' });
    if (b.action === 'simulate') {
      return json(res, 200, { simulation: await simulatePromo(b) });
    }
    if (b.action === 'save') {
      const kind = String(b.kind || '');
      const name = String(b.name || '').trim();
      if (!KINDS.includes(kind) || !name) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      if (kind === 'code' && !String(b.code || '').trim()) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const status = STATUSES.includes(b.status) ? b.status : 'draft';
      const sim = await simulatePromo(b);
      if (!sim.allowed) return json(res, 422, { error: sim.message, simulation: sim });
      const discType = kind === 'topup_bonus' ? null : (b.discount_type === 'fixed' ? 'fixed' : 'percent');
      const discVal = kind === 'topup_bonus' ? null : Number(b.discount_value || 0);
      const bonusVal = kind === 'topup_bonus' ? Number(b.topup_bonus_value || 0) : null;
      const items = Array.isArray(b.items) ? b.items.filter((i) => i && UUID.test(String(i.ticket_type_id || ''))) : [];
      const pr = await q(
        `INSERT INTO promotions (event_id, name, kind, code, discount_type, discount_value, topup_bonus_value, max_uses, valid_from, valid_to, status, simulation, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::uuid) RETURNING id`,
        [b.event_id, name, kind, b.code ? String(b.code).trim().toUpperCase() : null, discType, discVal, bonusVal,
         b.max_uses ? Math.floor(Number(b.max_uses)) : null, b.valid_from || null, b.valid_to || null, status, JSON.stringify(sim), p.uid]
      );
      const promoId = pr[0].id;
      for (const it of items) {
        await q(
          `INSERT INTO promotion_items (promotion_id, ticket_type_id, quantity, topup_credit) VALUES ($1, $2, $3, $4)`,
          [promoId, it.ticket_type_id, Math.max(1, Math.floor(Number(it.quantity || 1))), Number(it.topup_credit || 0)]
        );
      }
      return json(res, 200, { id: promoId, simulation: sim });
    }
    if (b.action === 'set_status') {
      if (!UUID.test(String(b.id || '')) || !STATUSES.includes(b.status)) return json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
      await q(`UPDATE promotions SET status = $2 WHERE id = $1 AND event_id = $3`, [b.id, b.status, b.event_id]);
      return json(res, 200, { ok: true });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
