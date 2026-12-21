import { createHmac, timingSafeEqual } from 'node:crypto';

// Cliente PaySuite. Usa as mesmas variaveis de ambiente do projecto Teka:
// PAYSUITE_API_TOKEN, PAYSUITE_WEBHOOK_SECRET, PAYSUITE_BASE_URL,
// PAYSUITE_WEBHOOK_URL, PAYSUITE_RECONCILE_INTERVAL_MS, PAYSUITE_TIMEOUT,
// PAYSUITE_RETURN_URL.
// (PAYSUITE_API_URL mantem-se como fallback de compatibilidade.)

const base = () =>
  (process.env.PAYSUITE_BASE_URL || process.env.PAYSUITE_API_URL || 'https://paysuite.tech/api/v1').replace(/\/+$/, '');

const timeoutMs = () => {
  const n = Number(process.env.PAYSUITE_TIMEOUT || 20);
  return (Number.isFinite(n) && n >= 3 ? n : 20) * 1000;
};

export const reconcileIntervalMs = () => {
  const n = Number(process.env.PAYSUITE_RECONCILE_INTERVAL_MS || 60000);
  return Number.isFinite(n) && n > 0 ? n : 60000;
};

export const webhookUrl = () => (process.env.PAYSUITE_WEBHOOK_URL || '').trim();

const headers = () => ({
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Authorization: 'Bearer ' + process.env.PAYSUITE_API_TOKEN,
});

async function call(method, path, body) {
  const opts = { method, headers: headers(), body: body ? JSON.stringify(body) : undefined };
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opts.signal = AbortSignal.timeout(timeoutMs());
  const r = await fetch(base() + path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('PaySuite ' + r.status + ' ' + JSON.stringify(j).slice(0, 300));
  return j.data || j;
}

export const createPayment = ({ amount, reference, description, returnUrl, callbackUrl }) =>
  call('POST', '/payments', {
    amount: Number(amount).toFixed(2),
    reference,
    description,
    return_url: returnUrl,
    callback_url: callbackUrl,
    webhook_url: webhookUrl() || callbackUrl,
  });

export const getPayment = (id) => call('GET', '/payments/' + encodeURIComponent(id));

const st = (d) => String((d && d.status) || '').toLowerCase();
export const isPaid = (d) =>
  ['paid', 'completed', 'complete', 'success', 'successful', 'approved'].includes(st(d)) ||
  !!(d && d.transaction && d.transaction.paid_at);
export const isFailed = (d) => ['failed', 'cancelled', 'canceled', 'expired', 'rejected'].includes(st(d));

// X-Signature = hex(HMAC-SHA256(corpo, PAYSUITE_WEBHOOK_SECRET)), igual ao Teka.
export function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.PAYSUITE_WEBHOOK_SECRET || '';
  if (!secret) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''));
  const expected = createHmac('sha256', secret).update(body).digest('hex');
  const got = String(signature || '').trim().toLowerCase();
  if (!got) return false;
  const a = Buffer.from(expected, 'utf8'), b = Buffer.from(got, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
