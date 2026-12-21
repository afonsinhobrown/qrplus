import { q, json } from './_db.js';
import { sign, checkPin } from './_auth.js';

// Login da equipa por telemovel + PIN. Bloqueia 15 min apos 5 tentativas erradas.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
  try {
    const { phone, pin } = req.body || {};
    const r = await q(
      `SELECT u.id, u.full_name, u.pin_hash, u.pin_locked_until, u.status,
              COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), '{}') AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id WHERE u.phone = $1 GROUP BY u.id`,
      [String(phone || '')]
    );
    const u = r[0];
    const bad = () => json(res, 401, { error: 'Telemovel ou PIN incorrecto' });
    if (!u || u.status !== 'active' || !u.pin_hash) return bad();
    if (u.pin_locked_until && new Date(u.pin_locked_until) > new Date()) return json(res, 429, { error: 'Conta bloqueada por 15 minutos' });
    if (!checkPin(pin, u.pin_hash)) {
      await q(`UPDATE users SET pin_locked_until = CASE WHEN pin_fails + 1 >= 5 THEN now() + interval '15 minutes' END, pin_fails = CASE WHEN pin_fails + 1 >= 5 THEN 0 ELSE pin_fails + 1 END WHERE id = $1`, [u.id]);
      return bad();
    }
    await q(`UPDATE users SET pin_fails = 0, pin_locked_until = NULL WHERE id = $1`, [u.id]);
    const scopes = await q(`SELECT event_id FROM user_event_scopes WHERE user_id = $1`, [u.id]);
    const scopeIds = scopes.map((s) => s.event_id);
    const token = sign({ uid: u.id, name: u.full_name, roles: u.roles, scopes: scopeIds, exp: Date.now() + 12 * 3600 * 1000 });
    json(res, 200, { token, name: u.full_name, roles: u.roles, scopes: scopeIds });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
