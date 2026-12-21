import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const OPS = ['pos_operator', 'supervisor', 'novaera_admin', 'tecno_admin'];
const opt = (v) => (v && UUID.test(String(v)) ? v : null);

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      if (!staff(req, res)) return;
      const { event_id, number } = req.query;
      if (!UUID.test(String(event_id || '')) || !number) return json(res, 400, { error: 'Pedido invalido' });
      const r = await q(`SELECT card_number, status, wallet_balance(id)::float8 AS balance FROM cards WHERE card_number = $1 AND event_id = $2`, [String(number), event_id]);
      return r.length ? json(res, 200, r[0]) : json(res, 404, { error: 'card_not_found', code: 'card_not_found' });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, OPS);
    if (!p) return;
    const b = req.body || {};
    if (!UUID.test(String(b.event_id || '')) || !b.card_number) return json(res, 400, { error: 'Pedido invalido' });
    if (b.action === 'issue') {
      const r = await q(`SELECT issue_card($1::uuid, $2, $3::uuid, $4) AS id`, [b.event_id, String(b.card_number), p.uid, b.phone || null]);
      return json(res, 200, { card_id: r[0].id });
    }
    if (b.action === 'cash_topup') {
      const r = await q(`SELECT * FROM cash_topup($1::uuid, $2, $3::numeric, $4::uuid, $5::uuid, $6)`, [b.event_id, String(b.card_number), Number(b.amount), p.uid, opt(b.device_id), b.idem || null]);
      return json(res, 200, { balance: Number(r[0].out_balance), debt_open: Number(r[0].out_debt) });
    }
    json(res, 400, { error: 'Accao invalida' });
  } catch (e) { fail(res, e); }
}
