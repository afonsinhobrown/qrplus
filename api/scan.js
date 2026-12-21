import { timingSafeEqual } from 'node:crypto';
import { q, json, UUID } from './_db.js';
import { verify } from './_auth.js';

const same = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
};
const DOOR = ['door_operator', 'supervisor', 'novaera_admin', 'tecno_admin'];

// Leitura de bilhetes na porta: sessao da equipa (Bearer) ou chave tecnica (x-api-key).
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
  try {
    const sess = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
    let operator = null;
    if (sess && DOOR.some((r) => sess.roles.includes(r))) operator = sess.uid;
    else if (!(process.env.SCAN_API_KEY && same(req.headers['x-api-key'], process.env.SCAN_API_KEY)))
      return json(res, 401, { error: 'Nao autorizado' });
    const { code, event_id, device_id, operator_id, offline } = req.body || {};
    if (typeof code !== 'string' || !code || code.length > 200 || !UUID.test(String(event_id || '')))
      return json(res, 400, { error: 'Pedido invalido' });
    const ok = (v) => (v && UUID.test(String(v)) ? v : null);
    const r = await q(`SELECT scan_ticket($1, $2::uuid, $3::uuid, $4::uuid, $5::boolean) AS result`, [code, event_id, ok(device_id), operator || ok(operator_id), !!offline]);
    const t = await q(`SELECT tt.name FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id WHERE t.code = $1`, [code]);
    json(res, 200, { result: r[0].result, type: t[0] ? t[0].name : null });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
