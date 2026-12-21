import { q, json, UUID } from './_db.js';
import { staff, fail } from './_auth.js';
import { canAccessEvent } from './_scope.js';

const csvCell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';

export default async function handler(req, res) {
  try {
    const p = staff(req, res);
    if (!p) return;
    const eventId = String(req.query.event_id || '');
    if (!UUID.test(eventId)) return json(res, 400, { error: 'Pedido invalido' });
    if (!(await canAccessEvent(p, eventId))) return json(res, 403, { error: 'Sem permissao para este evento' });
    const [evRows, fin, ticketTypes, orders, doorHourly, scanSummary, posPoints, posProducts, cards, debts, debtList, payouts, refunds, promotions, balances] = await Promise.all([
      q(`SELECT e.id, e.name, e.slug, e.description, e.venue, e.city, e.starts_at, e.ends_at, e.capacity,
                e.organizer_kind, e.novaera_service_fee_pct::float8 AS novaera_service_fee_pct, e.status, e.created_at,
                get_param('vat_pct', e.id)::float8 AS vat_pct,
                o.name AS promoter_name, o.nuit, o.legal_rep_name, o.contact_phone, o.contact_email, o.plan_code, o.plan_status
         FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id = $1`, [eventId]),
      q(`SELECT event_id, event_name, tickets_sold::int AS tickets_sold, complimentary_tickets::int AS complimentary_tickets,
                gross_list_value::float8 AS gross_list_value, discounts::float8 AS discounts, ticket_revenue::float8 AS ticket_revenue,
                customer_fees::float8 AS customer_fees, total_collected::float8 AS total_collected,
                platform_fee_total::float8 AS platform_fee_total, novaera_fee_total::float8 AS novaera_fee_total,
                promoter_net_total::float8 AS promoter_net_total, pos_revenue::float8 AS pos_revenue,
                wallets_unspent_balance::float8 AS wallets_unspent_balance, cash_debt_open::float8 AS cash_debt_open
         FROM v_event_financial_report WHERE event_id = $1`, [eventId]),
      q(`SELECT tt.id, tt.name, tt.list_price::float8 AS list_price, tt.quantity, tt.max_per_order, tt.lot_order, tt.status,
                COALESCE(s.sold, 0)::int AS sold, COALESCE(s.revenue, 0)::float8 AS revenue,
                COALESCE(s.platform_fee, 0)::float8 AS platform_fee, COALESCE(s.novaera_fee, 0)::float8 AS novaera_fee,
                COALESCE(s.promoter_net, 0)::float8 AS promoter_net, COALESCE(s.complimentary, 0)::int AS complimentary
         FROM ticket_types tt LEFT JOIN (
           SELECT oi.ticket_type_id, count(*) AS sold, sum(oi.price_paid) AS revenue, sum(oi.platform_fee) AS platform_fee,
                  sum(oi.novaera_fee) AS novaera_fee, sum(oi.promoter_net) AS promoter_net,
                  count(*) FILTER (WHERE oi.is_complimentary) AS complimentary
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.event_id = $1 AND o.status IN ('paid','partially_refunded') GROUP BY 1
         ) s ON s.ticket_type_id = tt.id WHERE tt.event_id = $1 ORDER BY tt.lot_order, tt.list_price`, [eventId]),
      q(`SELECT o.id, o.status, o.invoice_number, o.invoice_name, o.invoice_nuit, o.buyer_email, o.buyer_phone,
                o.subtotal_list::float8 AS subtotal_list, o.discount_total::float8 AS discount_total,
                o.customer_fee::float8 AS customer_fee, o.total_paid::float8 AS total_paid, o.created_at, o.paid_at,
                (SELECT count(*)::int FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id WHERE oi.order_id = o.id) AS tickets_count
         FROM orders o WHERE o.event_id = $1 ORDER BY o.created_at DESC LIMIT 500`, [eventId]),
      q(`SELECT hour, entries::int AS entries, duplicates::int AS duplicates, rejected::int AS rejected
         FROM v_event_door_hourly WHERE event_id = $1 ORDER BY hour`, [eventId]),
      q(`SELECT result, count(*)::int AS n FROM ticket_scans WHERE event_id = $1 GROUP BY result ORDER BY result`, [eventId]),
      q(`SELECT pos_point, sales_count::int AS sales_count, revenue::float8 AS revenue
         FROM v_event_pos_sales WHERE event_id = $1 ORDER BY revenue DESC`, [eventId]),
      q(`SELECT p.name, sum(psi.quantity)::int AS qty, sum(psi.line_total)::float8 AS revenue
         FROM pos_sale_items psi JOIN pos_sales ps ON ps.id = psi.sale_id LEFT JOIN products p ON p.id = psi.product_id
         WHERE ps.event_id = $1 AND ps.status = 'completed' GROUP BY p.name ORDER BY revenue DESC LIMIT 50`, [eventId]),
      q(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active,
                count(*) FILTER (WHERE status = 'blocked')::int AS blocked, count(*) FILTER (WHERE status = 'refunded')::int AS refunded,
                COALESCE(sum(wallet_balance(id)), 0)::float8 AS outstanding_balance
         FROM cards WHERE event_id = $1`, [eventId]),
      q(`SELECT count(*)::int AS items, COALESCE(sum(amount_due), 0)::float8 AS total_due,
                COALESCE(sum(amount_paid), 0)::float8 AS total_paid, COALESCE(sum(amount_due - amount_paid), 0)::float8 AS open_debt
         FROM cash_debts WHERE event_id = $1`, [eventId]),
      q(`SELECT d.id, d.topup_amount::float8 AS topup_amount, d.fee_amount::float8 AS fee_amount,
                d.amount_due::float8 AS amount_due, d.amount_paid::float8 AS amount_paid, d.status, d.created_at, d.settled_at,
                u.full_name AS operator_name, c.card_number
         FROM cash_debts d LEFT JOIN users u ON u.id = d.operator_id LEFT JOIN cards c ON c.id = d.card_id
         WHERE d.event_id = $1 ORDER BY d.created_at DESC LIMIT 200`, [eventId]),
      q(`SELECT p.id, p.beneficiary_kind, o.name AS beneficiary_name, p.amount::float8 AS amount, p.status,
                p.paysuite_payout_id, p.approved_at, p.paid_at, p.created_at
         FROM payouts p JOIN organizations o ON o.id = p.beneficiary_org_id
         WHERE p.event_id = $1 ORDER BY p.created_at DESC`, [eventId]),
      q(`SELECT r.id, r.kind, r.amount::float8 AS amount, r.fee_retained::float8 AS fee_retained, r.status, r.reason,
                r.requested_at, r.processed_at, o.invoice_number, c.card_number
         FROM refunds r LEFT JOIN orders o ON o.id = r.order_id LEFT JOIN cards c ON c.id = r.card_id
         WHERE COALESCE(o.event_id, c.event_id) = $1 ORDER BY r.requested_at DESC`, [eventId]),
      q(`SELECT id, name, kind, code, discount_type, discount_value::float8 AS discount_value,
                topup_bonus_value::float8 AS topup_bonus_value, used_count, max_uses, status
         FROM promotions WHERE event_id = $1 ORDER BY created_at DESC`, [eventId]),
      q(`SELECT kind, COALESCE(sum(balance), 0)::float8 AS balance FROM v_account_balances
         WHERE event_id = $1 GROUP BY kind ORDER BY kind`, [eventId]),
    ]);
    if (!evRows.length) return json(res, 404, { error: 'Evento nao encontrado' });
    const event = evRows[0];
    const financial = fin[0] || {};
    const vatPct = Number(event.vat_pct || 16);
    const vatIncluded = Math.round(Number(financial.total_collected || 0) * vatPct / (100 + vatPct) * 100) / 100;
    const dossier = {
      generated_at: new Date().toISOString(), generated_by: p.name || 'Equipa',
      event, financial, ticket_types: ticketTypes, orders, door_hourly: doorHourly, scan_summary: scanSummary,
      pos_points: posPoints, pos_products: posProducts, cards: cards[0] || {}, debts: debts[0] || {}, debt_list: debtList,
      payouts, refunds, promotions, balances, vat_pct: vatPct, vat_included: vatIncluded,
    };
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const f = financial, rows = [];
      const sec = (title) => { rows.push([]); rows.push([title]); };
      rows.push(['DOSSIER DO EVENTO — QR+ NOVA ERA']);
      rows.push(['Evento', event.name]); rows.push(['Promotor', event.promoter_name]); rows.push(['Estado', event.status]);
      rows.push(['Início', event.starts_at]); rows.push(['Local', [event.venue, event.city].filter(Boolean).join(', ')]);
      rows.push(['Gerado em', dossier.generated_at]); rows.push(['Gerado por', dossier.generated_by]);
      sec('RESUMO FINANCEIRO'); rows.push(['Indicador', 'Valor', 'Unidade']);
      const finRows = [
        ['Bilhetes vendidos', f.tickets_sold ?? 0, ''], ['Bilhetes de cortesia', f.complimentary_tickets ?? 0, ''],
        ['Valor bruto de tabela', f.gross_list_value ?? 0, 'MZN'], ['Descontos', f.discounts ?? 0, 'MZN'],
        ['Receita de bilhetes', f.ticket_revenue ?? 0, 'MZN'], ['Taxa de serviço aos clientes', f.customer_fees ?? 0, 'MZN'],
        ['Total cobrado', f.total_collected ?? 0, 'MZN'], ['Tecnoincubadora (taxa sobre bilhetes)', f.platform_fee_total ?? 0, 'MZN'],
        ['QR+ / Nova Era (serviços de campo)', f.novaera_fee_total ?? 0, 'MZN'], ['Promotor (líquido de bilhetes)', f.promoter_net_total ?? 0, 'MZN'],
        ['Consumo em bares', f.pos_revenue ?? 0, 'MZN'], ['Saldo por devolver nos cartões', f.wallets_unspent_balance ?? 0, 'MZN'],
        ['Dívida em numerário em aberto', f.cash_debt_open ?? 0, 'MZN'], ['IVA incluído (' + vatPct + '%)', vatIncluded, 'MZN'],
      ];
      rows.push(...finRows);
      sec('TIPOS DE BILHETE'); rows.push(['Tipo', 'Preço tabela', 'Capacidade', 'Vendidos', 'Cortesias', 'Receita', 'Taxa plataforma', 'Taxa QR+', 'Líquido promotor']);
      for (const t of ticketTypes) rows.push([t.name, t.list_price, t.quantity, t.sold, t.complimentary, t.revenue, t.platform_fee, t.novaera_fee, t.promoter_net]);
      sec('ENCOMENDAS'); rows.push(['Factura', 'Estado', 'Comprador', 'E-mail/Telemóvel', 'Bilhetes', 'Subtotal', 'Desconto', 'Taxa cliente', 'Total pago', 'Data']);
      for (const o of orders) rows.push([o.invoice_number || o.id, o.status, o.invoice_name || '', o.buyer_email || o.buyer_phone || '', o.tickets_count, o.subtotal_list, o.discount_total, o.customer_fee, o.total_paid, o.created_at]);
      sec('PORTAS (POR HORA)'); rows.push(['Hora', 'Entradas', 'Duplicados', 'Recusados']);
      for (const d of doorHourly) rows.push([d.hour, d.entries, d.duplicates, d.rejected]);
      rows.push(['Leituras por resultado']); for (const s of scanSummary) rows.push([s.result, s.n]);
      sec('BAR / POS'); rows.push(['Ponto de venda', 'Vendas', 'Receita']);
      for (const pnt of posPoints) rows.push([pnt.pos_point, pnt.sales_count, pnt.revenue]);
      rows.push(['Produto', 'Quantidade', 'Receita']); for (const pr of posProducts) rows.push([pr.name || '—', pr.qty, pr.revenue]);
      sec('CARTÕES E DÍVIDAS'); rows.push(['Cartões emitidos', cards[0]?.total ?? 0]); rows.push(['Cartões activos', cards[0]?.active ?? 0]); rows.push(['Saldo por devolver', cards[0]?.outstanding_balance ?? 0]);
      rows.push(['Dívida total', debts[0]?.total_due ?? 0]); rows.push(['Dívida paga', debts[0]?.total_paid ?? 0]); rows.push(['Dívida em aberto', debts[0]?.open_debt ?? 0]);
      sec('PAYOUTS'); rows.push(['Beneficiário', 'Tipo', 'Valor', 'Estado', 'Criado']);
      for (const po of payouts) rows.push([po.beneficiary_name, po.beneficiary_kind, po.amount, po.status, po.created_at]);
      sec('REEMBOLSOS'); rows.push(['Tipo', 'Referência', 'Valor', 'Taxa retida', 'Estado', 'Motivo', 'Pedido']);
      for (const rf of refunds) rows.push([rf.kind, rf.invoice_number || rf.card_number || '', rf.amount, rf.fee_retained, rf.status, rf.reason || '', rf.requested_at]);
      sec('PROMOÇÕES'); rows.push(['Nome', 'Tipo', 'Código', 'Valor', 'Usos', 'Máx.', 'Estado']);
      for (const pr of promotions) rows.push([pr.name, pr.kind, pr.code || '', pr.discount_value ?? pr.topup_bonus_value ?? '', pr.used_count, pr.max_uses ?? '', pr.status]);
      sec('CONTAS CONTABILÍSTICAS (LIVRO-RAZÃO)'); rows.push(['Conta', 'Saldo']);
      for (const b of balances) rows.push([b.kind, b.balance]);
      const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', `attachment; filename="dossier-${event.slug || eventId}.csv"`);
      return res.status(200).send(csv);
    }
    json(res, 200, dossier);
  } catch (e) { fail(res, e); }
}
