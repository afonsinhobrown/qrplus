import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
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

export function hashPin(pin) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(String(pin), salt, 32).toString('hex');
}

// Exige sessao de funcionario e, opcionalmente, um dos perfis indicados.
export function staff(req, res, roles) {
  const p = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!p) { json(res, 401, { error: 'Sessao invalida ou expirada' }); return null; }
  if (roles && !roles.some((r) => p.roles.includes(r))) { json(res, 403, { error: 'Sem permissao' }); return null; }
  return p;
}

const MAP = [['card_not_found', 404], ['card_not_active', 409], ['invalid_amount', 400], ['insufficient_balance', 402],
  ['out_of_stock', 409], ['invalid_items', 400], ['point_not_found', 404], ['event_unavailable', 409], ['debt limit', 409], ['duplicate key', 409],
  ['event_not_found', 404], ['event_exists', 409], ['ticket_not_found', 404], ['ticket_not_transferable', 409],
  ['invalid_transfer', 400], ['refund_not_found', 404], ['refund_not_requested', 409], ['refund_window_closed', 409],
  ['below_refund_minimum', 400], ['payout blocked', 409], ['invalid_action', 400], ['promoter_not_found', 404],
  ['not_found', 404], ['user_not_found', 404], ['invalid_pin', 400], ['invalid_phone', 400], ['missing_fields', 400],
  ['org_not_approved', 403], ['not_promoter', 403], ['terms_required', 400], ['declaration_required', 400],
  ['trial_exhausted', 402], ['plan_required', 402]];
const MESSAGES = {
  'duplicate key': 'Ja existe um registo com esses dados',
  'payout blocked': 'Payout bloqueado: o evento tem divida em numerario pendente',
  'card_not_found': 'Cartao nao encontrado', 'card_not_active': 'Cartao nao esta activo',
  'insufficient_balance': 'Saldo insuficiente', 'invalid_amount': 'Valor invalido',
  'ticket_not_found': 'Bilhete nao encontrado', 'ticket_not_transferable': 'Bilhete nao pode ser transferido',
  'refund_not_found': 'Reembolso nao encontrado', 'refund_not_requested': 'Reembolso nao esta pendente',
  'refund_window_closed': 'Prazo de reembolso terminou', 'below_refund_minimum': 'Saldo abaixo do minimo para reembolso',
  'event_not_found': 'Evento nao encontrado', 'invalid_action': 'Accao invalida', 'missing_fields': 'Faltam campos obrigatorios',
  'invalid_phone': 'Telemovel invalido', 'invalid_pin': 'PIN invalido', 'invalid_transfer': 'Transferencia invalida',
  'debt limit': 'Limite de divida do tablet atingido. Paga a divida pela PaySuite.',
  'org_not_approved': 'A organização ainda não foi aprovada pela plataforma.',
  'terms_required': 'É necessário aceitar os Termos e Condições.',
  'declaration_required': 'É necessário declarar que o evento será organizado por ti e não para terceiros.',
  'trial_exhausted': 'O trial inclui apenas 1 evento. Escolhe um plano mensal no portal do promotor.',
  'plan_required': 'É necessária uma subscrição mensal activa para criar eventos.',
};
export function fail(res, e) {
  const m = String((e && e.message) || '');
  const hit = MAP.find(([k]) => m.includes(k));
  if (!hit) { console.error(e); return json(res, 500, { error: 'Erro interno' }); }
  json(res, hit[1], { error: MESSAGES[hit[0]] || hit[0], code: hit[0] });
}
