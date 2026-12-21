import { q } from './_db.js';

export const TERMS_VERSION = '2026-12-v1';
export const TRIAL_EVENT_LIMIT = 1;
export const FEE_KEYS = [
  'platform_fee_ticket_pct', 'platform_fee_ticket_min', 'customer_fee_pct', 'customer_fee_cap',
  'card_topup_fee_pct', 'card_price', 'refund_fee_pct', 'refund_fee_min', 'refund_min_balance',
  'refund_window_days', 'tablet_debt_limit', 'novaera_service_fee_min_pct', 'novaera_service_fee_max_pct', 'vat_pct',
];

export async function getPlans() {
  return q(`SELECT code, name, monthly_price_mzn::float8 AS monthly_price_mzn, events_limit, description, features, sort_order
           FROM subscription_plans WHERE active ORDER BY sort_order, monthly_price_mzn`);
}

export async function getFees() {
  const rows = await q(
    `SELECT DISTINCT ON (key) key, value::float8 AS value, unit, description
     FROM fee_parameters
     WHERE scope = 'global' AND key = ANY($1::text[])
     ORDER BY key, effective_from DESC, created_at DESC`,
    [FEE_KEYS]
  );
  const out = {};
  for (const r of rows) out[r.key] = { value: r.value, unit: r.unit, description: r.description };
  return out;
}

export async function getFeesAndPlans() {
  const [plans, fees] = await Promise.all([getPlans(), getFees()]);
  return { plans, fees, terms_version: TERMS_VERSION, trial_event_limit: TRIAL_EVENT_LIMIT };
}
