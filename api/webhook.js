import { q, json } from './_db.js';
import { settleOrder } from './_orders.js';

const HEX32 = /^[0-9a-f]{32}$/i;
const toUuid = (h) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

// O corpo do webhook so serve para identificar a encomenda.
// O estado do pagamento e sempre confirmado diretamente na PaySuite (settleOrder).
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
  try {
    const b = req.body || {};
    const d = b.data || b;
    const payId = d.id || d.payment_id || b.id || null;
    const ref = d.reference || b.reference || null;
    let orderId = null;
    if (payId) {
      const r = await q(`SELECT id FROM orders WHERE paysuite_reference = $1`, [String(payId)]);
      if (r.length) orderId = r[0].id;
    }
    if (!orderId && ref && HEX32.test(String(ref).replace(/-/g, ''))) {
      const r = await q(`SELECT id FROM orders WHERE id = $1`, [toUuid(String(ref).replace(/-/g, ''))]);
      if (r.length) orderId = r[0].id;
    }
    await q(
      `INSERT INTO webhook_events (provider_event_id, payload, status) VALUES ($1, $2::jsonb, 'received') ON CONFLICT DO NOTHING`,
      [String(payId || ref || 'unknown') + ':' + String(d.status || b.event || 'event'), JSON.stringify(b)]
    );
    if (!orderId) return json(res, 200, { ok: true, ignored: true });
    const state = await settleOrder(orderId);
    json(res, 200, { ok: true, state });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
