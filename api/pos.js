import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const OPS = ['pos_operator', 'supervisor', 'novaera_admin', 'tecno_admin'];
const opt = (v) => (v && UUID.test(String(v)) ? v : null);

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      if (!staff(req, res)) return;
      if (!UUID.test(String(req.query.event_id || ''))) return json(res, 400, { error: 'Pedido invalido' });
      const r = await q(
        `SELECT pp.id AS point_id, pp.name AS point, p.id AS product_id, p.name, p.price::float8 AS price, p.stock
         FROM pos_points pp LEFT JOIN products p ON p.pos_point_id = pp.id AND p.active WHERE pp.event_id = $1 ORDER BY pp.name, p.name`,
        [req.query.event_id]
      );
      return json(res, 200, { items: r });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, OPS);
    if (!p) return;
    const b = req.body || {};
    const items = Array.isArray(b.items) ? b.items.map((i) => ({ product_id: i.product_id, qty: Math.floor(Number(i.qty)) })) : [];
    if (!UUID.test(String(b.event_id || '')) || !UUID.test(String(b.point_id || '')) || !b.card_number || !items.length ||
        items.some((i) => !UUID.test(String(i.product_id)) || !(i.qty >= 1 && i.qty <= 50)))
      return json(res, 400, { error: 'Pedido invalido' });
    const r = await q(`SELECT * FROM pos_sale($1::uuid, $2::uuid, $3, $4::jsonb, $5::uuid, $6::uuid, $7)`,
      [b.event_id, b.point_id, String(b.card_number), JSON.stringify(items), p.uid, opt(b.device_id), b.ref || null]);
    json(res, 200, { sale_id: r[0].out_sale_id, total: Number(r[0].out_total), balance: Number(r[0].out_balance) });
  } catch (e) { fail(res, e); }
}
