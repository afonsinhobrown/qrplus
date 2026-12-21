import { q } from './_db.js';
import { getPayment, isPaid, isFailed } from './_paysuite.js';

// Marca a encomenda como paga e emite os bilhetes, uma unica vez (idempotente).
const FINALIZE = `
WITH upd AS (
  UPDATE orders SET status = 'paid', paid_at = now()
  WHERE id = $1 AND status = 'pending'
  RETURNING id, event_id, promotion_id
), promo AS (
  UPDATE promotions SET used_count = used_count + 1
  WHERE id IN (SELECT promotion_id FROM upd WHERE promotion_id IS NOT NULL)
  RETURNING id
)
INSERT INTO tickets (order_item_id, event_id, ticket_type_id)
SELECT oi.id, upd.event_id, oi.ticket_type_id
FROM upd JOIN order_items oi ON oi.order_id = upd.id`;

// Confirma o pagamento diretamente na PaySuite (nunca confia so no corpo do webhook).
export async function settleOrder(orderId) {
  const r = await q(
    `SELECT id, status, paysuite_reference, total_paid::float8 AS total_paid FROM orders WHERE id = $1`,
    [orderId]
  );
  const o = r[0];
  if (!o) return 'unknown';
  if (o.status !== 'pending') return o.status;
  if (!o.paysuite_reference || !process.env.PAYSUITE_API_TOKEN) return 'pending';
  const p = await getPayment(o.paysuite_reference);
  if (isPaid(p)) {
    if (p.amount != null && Math.abs(Number(p.amount) - o.total_paid) > 0.01) return 'pending';
    await q(FINALIZE, [orderId]);
    return 'paid';
  }
  if (isFailed(p)) {
    await q(`UPDATE orders SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]);
    return 'failed';
  }
  return 'pending';
}
