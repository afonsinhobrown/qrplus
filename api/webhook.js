import { q, json } from './_db.js';
import { settleOrder } from './_orders.js';
import { verifyWebhookSignature } from './_paysuite.js';

const HEX32 = /^[0-9a-f]{32}$/i;
const toUuid = (h) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

// Ler o corpo exactamente como chegou (para validar a assinatura HMAC).
async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody);
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body));
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

// O corpo do webhook so serve para identificar a encomenda (apos validar X-Signature).
// O estado do pagamento e sempre confirmado diretamente na PaySuite (settleOrder).
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
  try {
    if (!(process.env.PAYSUITE_WEBHOOK_SECRET || '').trim()) return json(res, 503, { error: 'webhook nao configurado' });
    const raw = await readRawBody(req);
    const signature = req.headers['x-signature'] || req.headers['X-Signature'];
    if (!verifyWebhookSignature(raw, signature)) return json(res, 401, { error: 'assinatura invalida' });
    let b = {};
    try { b = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch { return json(res, 400, { error: 'JSON invalido' }); }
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
