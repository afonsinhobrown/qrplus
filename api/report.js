import { q, json, UUID } from './_db.js';
import { staff } from './_auth.js';

const csvCell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';

// Relatorio do evento (so supervisor / administradores).
export default async function handler(req, res) {
  const p = staff(req, res, ['supervisor', 'novaera_admin', 'tecno_admin']);
  if (!p) return;
  const id = String(req.query.event_id || '');
  if (!UUID.test(id)) return json(res, 400, { error: 'Pedido invalido' });
  try {
    const ok = await q(`SELECT user_event_allowed($1::uuid, $2::uuid) AS ok`, [p.uid, id]);
    if (!(ok[0] && ok[0].ok)) return json(res, 403, { error: 'Sem permissao para este evento' });
    const [fin, door, pos, debt, cards, ev] = await Promise.all([
      q(`SELECT * FROM v_event_financial_report WHERE event_id = $1`, [id]),
      q(`SELECT hour, entries, duplicates, rejected FROM v_event_door_hourly WHERE event_id = $1 ORDER BY hour`, [id]),
      q(`SELECT pos_point, sales_count, revenue::float8 AS revenue FROM v_event_pos_sales WHERE event_id = $1`, [id]),
      q(`SELECT COALESCE(open_debt, 0)::float8 AS open_debt, open_items FROM v_event_open_debt WHERE event_id = $1`, [id]),
      q(`SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'refunded')::int AS refunded FROM cards WHERE event_id = $1`, [id]),
      q(`SELECT name, slug, status, starts_at FROM events WHERE id = $1`, [id]),
    ]);
    const payload = { financial: fin[0] || null, door, pos, debt: debt[0] || { open_debt: 0, open_items: 0 }, cards: cards[0].n, cards_refunded: cards[0].refunded, event: ev[0] || null };
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const f = payload.financial || {};
      const rows = [
        ['Evento', payload.event?.name || '', ''],
        ['Estado', payload.event?.status || '', ''],
        ['Indicador', 'Valor', ''],
        ['Bilhetes vendidos', f.tickets_sold ?? 0, ''],
        ['Bilhetes de cortesia', f.complimentary_tickets ?? 0, ''],
        ['Receita de bilhetes', f.ticket_revenue ?? 0, 'MZN'],
        ['Taxas de servico aos clientes', f.customer_fees ?? 0, 'MZN'],
        ['Tecnoincubadora (taxa sobre bilhetes)', f.platform_fee_total ?? 0, 'MZN'],
        ['QR+ / Nova Era (servicos de campo)', f.novaera_fee_total ?? 0, 'MZN'],
        ['Promotor (liquido de bilhetes)', f.promoter_net_total ?? 0, 'MZN'],
        ['Consumo em bares', f.pos_revenue ?? 0, 'MZN'],
        ['Saldo por devolver nos cartoes', f.wallets_unspent_balance ?? 0, 'MZN'],
        ['Divida em numerario', payload.debt.open_debt ?? 0, 'MZN'],
        ['Cartoes emitidos', payload.cards ?? 0, ''],
        [],
        ['Vendas por ponto', 'Vendas', 'Receita (MZN)'],
        ...payload.pos.map((r) => [r.pos_point, r.sales_count, r.revenue]),
        [],
        ['Entradas por hora', 'Entradas', 'Duplicados', 'Recusados'],
        ...payload.door.map((r) => [r.hour, r.entries, r.duplicates, r.rejected]),
      ];
      const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', `attachment; filename="relatorio-${payload.event?.slug || id}.csv"`);
      return res.status(200).send(csv);
    }
    json(res, 200, payload);
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
