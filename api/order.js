import { q, json, UUID } from './_db.js';
import { settleOrder } from './_orders.js';

// Pagina de retorno: mostra o estado da encomenda e, se paga, os bilhetes (codigo do QR).
export default async function handler(req, res) {
  try {
    const id = String(req.query.id || '');
    if (!UUID.test(id)) return json(res, 400, { error: 'Encomenda invalida' });
    try { await settleOrder(id); } catch (e) { console.error(e); }
    const o = await q(
      `SELECT o.id, o.status, o.total_paid::float8 AS total_paid, o.subtotal_list::float8 AS subtotal_list,
              o.discount_total::float8 AS discount_total, o.customer_fee::float8 AS customer_fee,
              o.invoice_number, o.invoice_nuit, o.invoice_name,
              e.name AS event_name, e.starts_at, e.venue, e.slug AS event_slug,
              org.name AS promoter_name,
              get_param('vat_pct', o.event_id)::float8 AS vat_pct
       FROM orders o JOIN events e ON e.id = o.event_id JOIN organizations org ON org.id = e.organization_id
       WHERE o.id = $1`,
      [id]
    );
    if (!o.length) return json(res, 404, { error: 'Encomenda nao encontrada' });
    let tickets = [];
    if (o[0].status === 'paid') {
      tickets = await q(
        `SELECT t.code, tt.name AS type, t.status FROM tickets t
         JOIN order_items oi ON oi.id = t.order_item_id JOIN ticket_types tt ON tt.id = t.ticket_type_id
         WHERE oi.order_id = $1 ORDER BY t.issued_at`,
        [id]
      );
    }
    const order = o[0];
    if (order.vat_pct != null) {
      order.vat_included = Math.round(order.total_paid * order.vat_pct / (100 + order.vat_pct) * 100) / 100;
    }
    json(res, 200, { order, tickets });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
