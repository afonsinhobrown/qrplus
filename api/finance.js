import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';
import { accessibleEventIds, isAdmin, promoterOrgIds } from './_scope.js';

const NUM_KEYS = ['tickets_sold', 'complimentary_tickets', 'gross_list_value', 'discounts', 'ticket_revenue', 'customer_fees',
  'total_collected', 'platform_fee_total', 'novaera_fee_total', 'promoter_net_total', 'pos_revenue',
  'wallets_unspent_balance', 'cash_debt_open'];

export default async function handler(req, res) {
  try {
    const p = staff(req, res, ['promoter_owner', 'promoter_staff', 'supervisor', 'novaera_admin', 'tecno_admin']);
    if (!p) return;
    const eventId = req.query.event_id ? String(req.query.event_id) : null;
    if (eventId && !UUID.test(eventId)) return json(res, 400, { error: 'Pedido invalido' });
    const [ids, orgs] = await Promise.all([accessibleEventIds(p, eventId), promoterOrgIds(p)]);
    const emptyTotals = Object.fromEntries(NUM_KEYS.map((k) => [k, 0]));
    if (!ids.length) return json(res, 200, { events: [], totals: emptyTotals, payouts: [], refunds: [], balances: [], organization: null });
    const [events, payouts, refunds, balances, orgRows] = await Promise.all([
      q(
        `SELECT r.event_id, r.event_name, r.tickets_sold::int AS tickets_sold, r.complimentary_tickets::int AS complimentary_tickets,
                r.gross_list_value::float8 AS gross_list_value, r.discounts::float8 AS discounts,
                r.ticket_revenue::float8 AS ticket_revenue, r.customer_fees::float8 AS customer_fees,
                r.total_collected::float8 AS total_collected, r.platform_fee_total::float8 AS platform_fee_total,
                r.novaera_fee_total::float8 AS novaera_fee_total, r.promoter_net_total::float8 AS promoter_net_total,
                r.pos_revenue::float8 AS pos_revenue, r.wallets_unspent_balance::float8 AS wallets_unspent_balance,
                r.cash_debt_open::float8 AS cash_debt_open,
                e.slug, e.status AS event_status, e.starts_at, e.ends_at, e.organization_id, org.name AS promoter_name
         FROM v_event_financial_report r
         JOIN events e ON e.id = r.event_id
         JOIN organizations org ON org.id = e.organization_id
         WHERE r.event_id = ANY($1::uuid[])
         ORDER BY e.starts_at DESC`,
        [ids]
      ),
      q(
        `SELECT po.id, po.event_id, e.name AS event_name, po.beneficiary_org_id, o.name AS beneficiary_name,
                po.beneficiary_kind, po.amount::float8 AS amount, po.status, po.paysuite_payout_id,
                po.approved_at, po.paid_at, po.created_at
         FROM payouts po JOIN events e ON e.id = po.event_id JOIN organizations o ON o.id = po.beneficiary_org_id
         WHERE po.event_id = ANY($1::uuid[]) ORDER BY po.created_at DESC`,
        [ids]
      ),
      q(
        `SELECT r.id, r.kind, r.order_id, r.card_id, r.amount::float8 AS amount, r.fee_retained::float8 AS fee_retained,
                r.status, r.reason, r.requested_at, r.processed_at, o.buyer_email, o.buyer_phone, o.invoice_number,
                c.card_number, COALESCE(o.event_id, c.event_id) AS event_id, e.name AS event_name
         FROM refunds r
         LEFT JOIN orders o ON o.id = r.order_id
         LEFT JOIN cards c ON c.id = r.card_id
         JOIN events e ON e.id = COALESCE(o.event_id, c.event_id)
         WHERE COALESCE(o.event_id, c.event_id) = ANY($1::uuid[])
         ORDER BY r.requested_at DESC`,
        [ids]
      ),
      q(
        `SELECT kind, COALESCE(sum(balance), 0)::float8 AS balance FROM v_account_balances
         WHERE event_id = ANY($1::uuid[]) GROUP BY kind ORDER BY kind`,
        [ids]
      ),
      orgs.length ? q(`SELECT id, name, plan_code, plan_status, trial_events_used FROM organizations WHERE id = $1`, [orgs[0]]) : Promise.resolve([]),
    ]);
    const totals = Object.fromEntries(NUM_KEYS.map((k) => [k, events.reduce((a, r) => a + Number(r[k] || 0), 0)]));
    const visPayouts = isAdmin(p) ? payouts : payouts.filter((x) => orgs.includes(x.beneficiary_org_id));
    const visBalances = isAdmin(p) ? balances : balances;
    json(res, 200, {
      events, totals, payouts: visPayouts, refunds, balances: visBalances,
      organization: orgRows[0] || null,
      is_admin: isAdmin(p),
    });
  } catch (e) { fail(res, e); }
}
