// Cliente PaySuite. Os nomes dos campos seguem o que os SDKs publicos mostram
// (amount, reference, description, return_url, callback_url -> id, checkout_url).
// Confirmar contra paysuite.tech/docs antes de ir para producao.
const base = () => process.env.PAYSUITE_API_URL || 'https://paysuite.tech/api/v1';
const headers = () => ({
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Authorization: 'Bearer ' + process.env.PAYSUITE_API_TOKEN,
});

async function call(method, path, body) {
  const r = await fetch(base() + path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined });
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
    webhook_url: callbackUrl,
  });

export const getPayment = (id) => call('GET', '/payments/' + encodeURIComponent(id));

const st = (d) => String((d && d.status) || '').toLowerCase();
export const isPaid = (d) =>
  ['paid', 'completed', 'complete', 'success', 'successful', 'approved'].includes(st(d)) ||
  !!(d && d.transaction && d.transaction.paid_at);
export const isFailed = (d) => ['failed', 'cancelled', 'canceled', 'expired', 'rejected'].includes(st(d));
