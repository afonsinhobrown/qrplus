import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';

const OPS = ['pos_operator', 'supervisor', 'novaera_admin', 'tecno_admin'];
const opt = (v) => (v && UUID.test(String(v)) ? v : null);
const allowed = async (p, eventId) => {
  const r = await q(`SELECT user_event_allowed($1::uuid, $2::uuid) AS ok`, [p.uid, eventId]);
  return !!(r[0] && r[0].ok);
};

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res);
      if (!p) return;
      const { event_id, number } = req.query;
      if (!UUID.test(String(event_id || '')) || !number) return json(res, 400, { error: 'Pedido invalido' });
      if (!(await allowed(p, event_id))) return json(res, 403, { error: 'Sem permissao para este evento' });
      const r = await q(`SELECT card_number, status, wallet_balance(id)::float8 AS balance FROM cards WHERE card_number = $1 AND event_id = $2`, [String(number), event_id]);
      return r.length ? json(res, 200, r[0]) : json(res, 404, { error: 'card_not_found', code: 'card_not_found' });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, OPS);
    if (!p) return;
    const b = req.body || {};
    if (!UUID.test(String(b.event_id || '')) || (b.action !== 'issue' && !b.card_number)) return json(res, 400, { error: 'Pedido invalido' });
    if (!(await allowed(p, b.event_id))) return json(res, 403, { error: 'Sem permissao para este evento' });
    if (b.action === 'issue') {
      const given = String(b.card_number || '').trim();
      let number = given;
      for (let i = 0; i < 5; i++) {
        try {
          if (!number) {
            const r = await q(`SELECT 'NE-' || lpad((COALESCE(max(CASE WHEN card_number ~ '^NE-[0-9]+$' THEN substring(card_number from 4)::int END),0)+1)::text,4,'0') AS n FROM cards`);
            number = r[0].n;
          }
          const r = await q(`SELECT issue_card($1::uuid, $2, $3::uuid, $4) AS id`, [b.event_id, number, p.uid, b.phone || null]);
          return json(res, 200, { card_id: r[0].id, card_number: number });
        } catch (e) {
          if (!given && /duplicate|unique/i.test(String(e.message))) { number = ''; continue; }
          throw e;
        }
      }
      return json(res, 409, { error: 'Nao foi possivel gerar numero de cartao' });
    }
    if (b.action === 'cash_topup') {
      const r = await q(`SELECT * FROM cash_topup($1::uuid, $2, $3::numeric, $4::uuid, $5::uuid, $6)`, [b.event_id, String(b.card_number), Number(b.amount), p.uid, opt(b.device_id), b.idem || null]);
      return json(res, 200, { balance: Number(r[0].out_balance), debt_open: Number(r[0].out_debt) });
    }
    if (b.action === 'block') {
      const r = await q(`SELECT block_card($1::uuid, $2, $3::uuid) AS id`, [b.event_id, String(b.card_number), p.uid]);
      return json(res, 200, { card_id: r[0].id, status: 'blocked' });
    }
    if (b.action === 'replace') {
      if (!b.new_card_number) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const r = await q(`SELECT * FROM replace_card($1::uuid, $2, $3, $4::uuid)`, [b.event_id, String(b.card_number), String(b.new_card_number), p.uid]);
      return json(res, 200, { card_id: r[0].out_card_id, card_number: String(b.new_card_number), balance: Number(r[0].out_balance) });
    }
    if (b.action === 'transfer') {
      if (!b.to_card_number || !(Number(b.amount) > 0)) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const r = await q(`SELECT * FROM transfer_card_balance($1::uuid, $2, $3, $4::numeric, $5::uuid, $6)`,
        [b.event_id, String(b.card_number), String(b.to_card_number), Number(b.amount), p.uid, b.idem || null]);
      return json(res, 200, { from_balance: Number(r[0].out_from_balance), to_balance: Number(r[0].out_to_balance) });
    }
    json(res, 400, { error: 'Accao invalida' });
  } catch (e) { fail(res, e); }
}
