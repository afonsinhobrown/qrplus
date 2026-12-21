import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import { json } from './_db.js';

const mac = (body) => createHmac('sha256', process.env.SESSION_SECRET).update(body).digest('base64url');

export function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + mac(body);
}

export function verify(token) {
  if (!token || !process.env.SESSION_SECRET) return null;
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

export function checkPin(pin, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const h = scryptSync(String(pin), salt, 32), s = Buffer.from(hash, 'hex');
  return s.length === h.length && timingSafeEqual(h, s);
}

// Exige sessao de funcionario e, opcionalmente, um dos perfis indicados.
export function staff(req, res, roles) {
  const p = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!p) { json(res, 401, { error: 'Sessao invalida ou expirada' }); return null; }
  if (roles && !roles.some((r) => p.roles.includes(r))) { json(res, 403, { error: 'Sem permissao' }); return null; }
  return p;
}

const MAP = [['card_not_found', 404], ['card_not_active', 409], ['invalid_amount', 400], ['insufficient_balance', 402],
  ['out_of_stock', 409], ['invalid_items', 400], ['point_not_found', 404], ['event_unavailable', 409], ['debt limit', 409], ['duplicate key', 409]];
export function fail(res, e) {
  const m = String((e && e.message) || '');
  const hit = MAP.find(([k]) => m.includes(k));
  if (!hit) { console.error(e); return json(res, 500, { error: 'Erro interno' }); }
  const msg = hit[0] === 'debt limit' ? 'Limite de divida do tablet atingido. Paga a divida pela PaySuite.' : hit[0] === 'duplicate key' ? 'Ja existe' : hit[0];
  json(res, hit[1], { error: msg, code: hit[0] });
}
