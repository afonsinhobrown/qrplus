import { q, json } from './_db.js';

export default async function handler(req, res) {
  try {
    const slug = String(req.query.slug || '').trim();
    if (!slug) {
      const events = await q(
        `SELECT e.id, e.name, e.slug, e.description, e.venue, e.city, e.starts_at, e.ends_at, e.status,
                o.name AS promoter_name,
                COALESCE((SELECT min(tt.list_price) FROM ticket_types tt
                          WHERE tt.event_id = e.id AND tt.status = 'active' AND NOT tt.is_complimentary), 0)::float8 AS min_price
         FROM events e JOIN organizations o ON o.id = e.organization_id
         WHERE e.status IN ('published','live')
         ORDER BY e.starts_at ASC`
      );
      return json(res, 200, { events });
    }
    const ev = await q(
      `SELECT id, name, slug, description, venue, city, starts_at, ends_at, status FROM events WHERE slug = $1 AND status IN ('published','live')`,
      [slug]
    );
    if (!ev.length) return json(res, 404, { error: 'Evento nao encontrado' });
    const types = await q(
      `SELECT tt.id, tt.name, tt.list_price::float8 AS list_price, tt.quantity - COALESCE(s.sold, 0)::int AS available, tt.max_per_order, tt.sales_start, tt.sales_end
       FROM ticket_types tt
       LEFT JOIN (
         SELECT oi.ticket_type_id, count(*) AS sold FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE o.status = 'paid' OR (o.status = 'pending' AND o.created_at > now() - interval '15 minutes')
         GROUP BY 1
       ) s ON s.ticket_type_id = tt.id
       WHERE tt.event_id = $1 AND tt.status = 'active' AND NOT tt.is_complimentary
       ORDER BY tt.lot_order, tt.list_price`,
      [ev[0].id]
    );
    json(res, 200, { event: ev[0], ticket_types: types });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'Erro interno' });
  }
}
