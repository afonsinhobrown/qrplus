import { randomUUID } from 'node:crypto';
import { q, json, UUID } from './_db.js';
import { createPayment } from './_paysuite.js';

const r2 = (x) => Math.round(x * 100) / 100;

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
  try {
    if (!process.env.PAYSUITE_API_TOKEN)
      return json(res, 503, { error: 'Pagamentos ainda nao configurados (falta PAYSUITE_API_TOKEN).' });
    const b = req.body || {};
    const email = String(b.buyer_email || '').trim();
    const phone = String(b.buyer_phone || '').trim();
    if (!UUID.test(String(b.event_id || ''))) return json(res, 400, { error: 'Evento invalido' });
    if (!email && !phone) return json(res, 400, { error: 'Indica e-mail ou telemovel para receber o bilhete.' });
    const items = Array.isArray(b.items) ? b.items : [];
    const want = new Map();
    for (const it of items) {
      const n = Math.floor(Number(it.qty));
      if (!UUID.test(String(it.ticket_type_id || '')) || !(n >= 1 && n <= 10)) return json(res, 400, { error: 'Bilhetes invalidos' });
      want.set(it.ticket_type_id, (want.get(it.ticket_type_id) || 0) + n);
    }
    if (!want.size) return json(res, 400, { error: 'Escolhe pelo menos um bilhete.' });
    if ([...want.values()].reduce((a, c) => a + c, 0) > 20) return json(res, 400, { error: 'Maximo de 20 bilhetes por compra.' });

    const ev = await q(`SELECT id, status FROM events WHERE id = $1`, [b.event_id]);
    if (!ev.length || !['published', 'live'].includes(ev[0].status)) return json(res, 404, { error: 'Evento indisponivel' });

    const types = await q(
      `SELECT id, name, list_price::float8 AS list_price, quantity, status, is_complimentary, max_per_order, sales_start, sales_end
       FROM ticket_types WHERE event_id = $1 AND id = ANY($2::uuid[])`,
      [b.event_id, [...want.keys()]]
    );
    if (types.length !== want.size) return json(res, 400, { error: 'Bilhete invalido para este evento' });
    const sold = await q(
      `SELECT oi.ticket_type_id AS id, count(*)::int AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.event_id = $1 AND (o.status = 'paid' OR (o.status = 'pending' AND o.created_at > now() - interval '15 minutes'))
       GROUP BY 1`,
      [b.event_id]
    );
    const soldMap = new Map(sold.map((r) => [r.id, r.n]));
    const now = Date.now();
    for (const t of types) {
      const n = want.get(t.id);
      if (t.status !== 'active' || t.is_complimentary) return json(res, 409, { error: t.name + ' indisponivel' });
      if ((t.sales_start && new Date(t.sales_start) > now) || (t.sales_end && new Date(t.sales_end) < now))
        return json(res, 409, { error: t.name + ' fora do periodo de venda' });
      if (n > t.max_per_order) return json(res, 400, { error: 'Maximo de ' + t.max_per_order + ' por compra para ' + t.name });
      if ((soldMap.get(t.id) || 0) + n > t.quantity) return json(res, 409, { error: t.name + ' esgotado ou sem stock suficiente' });
    }

    const promos = await q(
      `SELECT id, kind, code, discount_type, discount_value::float8 AS discount_value
       FROM promotions
       WHERE event_id = $1 AND status = 'active' AND kind IN ('code','early_bird','package')
         AND (valid_from IS NULL OR valid_from <= now()) AND (valid_to IS NULL OR valid_to >= now())
         AND (max_uses IS NULL OR used_count < max_uses)`,
      [b.event_id]
    );
    let codePromo = null;
    if (b.promo_code) {
      codePromo = promos.find((p) => p.kind === 'code' && String(p.code || '').toUpperCase() === String(b.promo_code).trim().toUpperCase());
      if (!codePromo) return json(res, 422, { error: 'Codigo promocional invalido ou expirado.' });
    }
    const pkgIds = promos.filter((p) => p.kind === 'package').map((p) => p.id);
    const pkgRows = pkgIds.length
      ? await q(`SELECT promotion_id, ticket_type_id, quantity FROM promotion_items WHERE promotion_id = ANY($1::uuid[])`, [pkgIds])
      : [];
    const matchesPackage = (p) => {
      const rows = pkgRows.filter((r) => r.promotion_id === p.id);
      if (!rows.length) return false;
      const need = new Map();
      for (const r of rows) need.set(r.ticket_type_id, (need.get(r.ticket_type_id) || 0) + Number(r.quantity));
      if (need.size !== want.size) return false;
      for (const [k, v] of need) if (want.get(k) !== v) return false;
      return true;
    };
    const candidates = [];
    if (codePromo) candidates.push(codePromo);
    for (const p of promos) {
      if (p.kind === 'early_bird' || (p.kind === 'package' && matchesPackage(p))) candidates.push(p);
    }
    const allList = [];
    for (const t of types) for (let i = 0; i < want.get(t.id); i++) allList.push(t.list_price);
    const subtotal = r2(allList.reduce((a, c) => a + c, 0));
    const pricesFor = (promo) => {
      const list = [], paid = [];
      for (const t of types) {
        for (let i = 0; i < want.get(t.id); i++) {
          const l = t.list_price;
          let d = 0;
          if (promo) {
            if (promo.discount_type === 'percent') d = l * Math.min(100, Math.max(0, promo.discount_value)) / 100;
            else if (promo.kind === 'package') {
              const eff = subtotal > 0 ? Math.min(100, promo.discount_value / subtotal * 100) : 0;
              d = l * eff / 100;
            } else d = Math.min(l, Math.max(0, promo.discount_value));
          }
          list.push(l); paid.push(r2(Math.max(0, l - d)));
        }
      }
      return { list, paid };
    };
    const getFees = (list, paid) => q(
      `SELECT t.idx::int AS idx, f.platform_fee::float8 AS platform_fee, f.customer_fee::float8 AS customer_fee,
              f.novaera_fee::float8 AS novaera_fee, f.promoter_net::float8 AS promoter_net
       FROM unnest($2::numeric[], $3::numeric[]) WITH ORDINALITY AS t(lp, pp, idx),
            LATERAL compute_ticket_fees($1::uuid, t.lp, t.pp, false) f
       ORDER BY t.idx`,
      [b.event_id, list, paid]
    );
    // As taxas vem sempre da base de dados (regras configuraveis), nunca do cliente.
    let best = null;
    for (const promo of candidates) {
      const pr = pricesFor(promo);
      const fees = await getFees(pr.list, pr.paid);
      const cfCand = r2(fees.reduce((a, f) => a + f.customer_fee, 0));
      const paidCand = r2(pr.paid.reduce((a, c) => a + c, 0));
      const totalCand = r2(paidCand + cfCand);
      if (promo === codePromo && fees.some((f) => f.promoter_net < 0))
        return json(res, 422, { error: 'Este codigo nao pode ser aplicado a este evento.' });
      if (fees.some((f) => f.promoter_net < 0)) continue;
      if (!best || totalCand < best.total) best = { promo, list: pr.list, paid: pr.paid, fees, cf: cfCand, paidSum: paidCand, total: totalCand };
    }
    if (!best) {
      const pr = pricesFor(null);
      const fees = await getFees(pr.list, pr.paid);
      const cfCand = r2(fees.reduce((a, f) => a + f.customer_fee, 0));
      const paidCand = r2(pr.paid.reduce((a, c) => a + c, 0));
      best = { promo: null, list: pr.list, paid: pr.paid, fees, cf: cfCand, paidSum: paidCand, total: r2(paidCand + cfCand) };
    }
    const promo = best.promo, tid = [], list = best.list, paid = best.paid, fees = best.fees;
    for (const t of types) for (let i = 0; i < want.get(t.id); i++) tid.push(t.id);
    const cf = best.cf, paidSum = best.paidSum, totalPay = best.total;
    if (!(totalPay > 0)) return json(res, 400, { error: 'Total invalido' });
    const snap = (
      await q(
        `SELECT jsonb_object_agg(k, get_param(k, $1::uuid)) AS s FROM unnest(ARRAY['platform_fee_ticket_pct','platform_fee_ticket_min','customer_fee_pct','customer_fee_cap']) k`,
        [b.event_id]
      )
    )[0].s;

    const orderId = randomUUID();
    await q(
      `WITH o AS (
         INSERT INTO orders (id, event_id, buyer_email, buyer_phone, promotion_id, subtotal_list, discount_total, customer_fee, total_paid, fee_snapshot, invoice_nuit, invoice_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $17, $18) RETURNING id
       )
       INSERT INTO order_items (order_id, ticket_type_id, list_price, price_paid, platform_fee, novaera_fee, promoter_net)
       SELECT o.id, u.t, u.l, u.p, u.pf, u.nf, u.net FROM o,
         unnest($11::uuid[], $12::numeric[], $13::numeric[], $14::numeric[], $15::numeric[], $16::numeric[]) AS u(t, l, p, pf, nf, net)`,
      [orderId, b.event_id, email || null, phone || null, promo ? promo.id : null, subtotal, r2(subtotal - paidSum), cf, totalPay, JSON.stringify(snap),
       tid, list, paid, fees.map((f) => f.platform_fee), fees.map((f) => f.novaera_fee), fees.map((f) => f.promoter_net),
       b.invoice_nuit ? String(b.invoice_nuit).trim() : null, b.invoice_name ? String(b.invoice_name).trim() : null]
    );

    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const base = (process.env.PAYSUITE_RETURN_URL || ('https://' + host)).replace(/\/+$/, '');
    const callbackUrl = (process.env.PAYSUITE_WEBHOOK_URL || base + '/api/webhook').trim();
    let pay;
    try {
      pay = await createPayment({
        amount: totalPay,
        reference: orderId.replace(/-/g, ''),
        description: 'Bilhetes QR+ Nova Era',
        returnUrl: base + '/?order=' + orderId,
        callbackUrl,
      });
      if (!pay || !pay.id || !pay.checkout_url) throw new Error('resposta PaySuite sem id/checkout_url');
    } catch (e) {
      console.error(e);
      await q(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
      return json(res, 502, { error: 'Nao foi possivel iniciar o pagamento. Tenta novamente.' });
    }
    await q(`UPDATE orders SET paysuite_reference = $2 WHERE id = $1`, [orderId, String(pay.id)]);
    json(res, 200, { order_id: orderId, checkout_url: pay.checkout_url, total: totalPay });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
