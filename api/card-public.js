import { q, json } from './_db.js';

// Consulta publica do cartao (o numero do cartao funciona como credencial de portador).
export default async function handler(req, res) {
  try {
    const number = String(req.query.number || '').trim();
    const slug = String(req.query.slug || '').trim();
    if (!number || number.length > 60) return json(res, 400, { error: 'Pedido invalido' });
    const r = await q(
      `SELECT c.id, c.card_number, c.status, c.event_id, e.name AS event_name, e.starts_at, e.venue,
              wallet_balance(c.id)::float8 AS balance
       FROM cards c JOIN events e ON e.id = c.event_id
       WHERE c.card_number = $1 AND ($2::text = '' OR e.slug = $2)`,
      [number, slug]
    );
    if (!r.length) return json(res, 404, { error: 'card_not_found', code: 'card_not_found' });
    const c = r[0];
    const tx = await q(
      `SELECT t.created_at, t.kind, t.description, le.amount::float8 AS amount
       FROM ledger_entries le JOIN ledger_transactions t ON t.id = le.transaction_id
       WHERE le.account_id = (SELECT wallet_account_id FROM cards WHERE id = $1)
       ORDER BY le.created_at DESC LIMIT 30`,
      [c.id]
    );
    json(res, 200, {
      card: { card_number: c.card_number, status: c.status, balance: c.balance, event_name: c.event_name, starts_at: c.starts_at, venue: c.venue },
      transactions: tx,
    });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
