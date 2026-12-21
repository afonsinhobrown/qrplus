import { q, json } from './_db.js';
import { fail } from './_auth.js';

const CHANNELS = ['email', 'sms', 'whatsapp'];

async function ticketInfo(code) {
  const r = await q(
    `SELECT t.id, t.code, t.status, t.holder_name, t.transfer_count, tt.name AS type, e.name AS event_name, e.starts_at, e.venue,
            o.id AS order_id, o.buyer_email, o.buyer_phone
     FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id JOIN events e ON e.id = t.event_id
     JOIN order_items oi ON oi.id = t.order_item_id JOIN orders o ON o.id = oi.order_id
     WHERE t.code = $1`,
    [code]
  );
  return r[0] || null;
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const code = String(req.query.code || '').trim();
      if (!code) return json(res, 400, { error: 'Pedido invalido' });
      const t = await ticketInfo(code);
      if (!t) return json(res, 404, { error: 'ticket_not_found', code: 'ticket_not_found' });
      return json(res, 200, { ticket: { code: t.code, status: t.status, type: t.type, event_name: t.event_name, starts_at: t.starts_at, venue: t.venue, transfer_count: t.transfer_count } });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const b = req.body || {};
    const code = String(b.code || '').trim();
    if (!code) return json(res, 400, { error: 'Pedido invalido' });
    const t = await ticketInfo(code);
    if (!t) return json(res, 404, { error: 'ticket_not_found', code: 'ticket_not_found' });

    if (b.action === 'transfer') {
      const toPhone = String(b.to_phone || '').trim();
      const toEmail = String(b.to_email || '').trim();
      if (!toPhone && !toEmail) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      if (t.status !== 'valid') return json(res, 409, { error: 'ticket_not_transferable', code: 'ticket_not_transferable' });
      let r = toPhone ? await q(`SELECT id FROM users WHERE phone = $1`, [toPhone]) : [];
      if (!r.length && toEmail) r = await q(`SELECT id FROM users WHERE lower(email) = lower($1)`, [toEmail]);
      let userId = r[0]?.id;
      if (!userId) {
        const ins = await q(
          `INSERT INTO users (full_name, phone, email) VALUES ($1, $2, $3) RETURNING id`,
          [String(b.to_name || 'Cliente').trim() || 'Cliente', toPhone || null, toEmail || null]
        );
        userId = ins[0].id;
      }
      const price = Math.max(0, Number(b.price || 0));
      await q(`SELECT transfer_ticket($1, $2::uuid, $3::numeric)`, [code, userId, price]);
      const shareText = `Bilhete ${t.type} — ${t.event_name}. Codigo: ${code}`;
      const channel = CHANNELS.includes(b.channel) ? b.channel : (toEmail ? 'email' : 'sms');
      const recipient = b.channel === 'email' ? (toEmail || toPhone) : (toPhone || toEmail);
      if (b.notify !== false) {
        await q(
          `INSERT INTO notifications (channel, recipient, subject, body, ticket_id, order_id)
           VALUES ($1, $2, $3, $4, $5::uuid, $6::uuid)`,
          [channel, recipient, `Bilhete ${t.event_name}`, shareText, t.id, t.order_id]
        );
      }
      return json(res, 200, { ok: true, ticket_id: t.id, share_text: shareText });
    }
    if (b.action === 'notify') {
      const channel = String(b.channel || '');
      const recipient = String(b.recipient || '').trim();
      if (!CHANNELS.includes(channel) || !recipient) return json(res, 400, { error: 'missing_fields', code: 'missing_fields' });
      const body = `Bilhete ${t.type} — ${t.event_name}. Codigo: ${code}`;
      await q(
        `INSERT INTO notifications (channel, recipient, subject, body, ticket_id, order_id)
         VALUES ($1, $2, $3, $4, $5::uuid, $6::uuid)`,
        [channel, recipient, `Bilhete ${t.event_name}`, body, t.id, t.order_id]
      );
      return json(res, 200, { ok: true, queued: true });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
