import { q, json, UUID } from './_db.js';
import { staff } from './_auth.js';

// Relatorio do evento (so supervisor / administradores).
export default async function handler(req, res) {
  const p = staff(req, res, ['supervisor', 'novaera_admin', 'tecno_admin']);
  if (!p) return;
  const id = String(req.query.event_id || '');
  if (!UUID.test(id)) return json(res, 400, { error: 'Pedido invalido' });
  try {
    const [fin, door, pos, debt, cards] = await Promise.all([
      q(`SELECT * FROM v_event_financial_report WHERE event_id = $1`, [id]),
      q(`SELECT hour, entries, duplicates, rejected FROM v_event_door_hourly WHERE event_id = $1 ORDER BY hour`, [id]),
      q(`SELECT pos_point, sales_count, revenue::float8 AS revenue FROM v_event_pos_sales WHERE event_id = $1`, [id]),
      q(`SELECT COALESCE(open_debt, 0)::float8 AS open_debt, open_items FROM v_event_open_debt WHERE event_id = $1`, [id]),
      q(`SELECT count(*)::int AS n FROM cards WHERE event_id = $1`, [id]),
    ]);
    json(res, 200, { financial: fin[0] || null, door, pos, debt: debt[0] || { open_debt: 0, open_items: 0 }, cards: cards[0].n });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
