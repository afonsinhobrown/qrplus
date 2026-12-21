import { q, json } from './_db.js';
import { staff, fail } from './_auth.js';
import { getFeesAndPlans, TERMS_VERSION } from './_plans.js';

async function promoterOrg(userId) {
  const r = await q(
    `SELECT o.id, o.name, o.status, o.plan_code, o.plan_status, o.trial_events_used,
            o.terms_accepted_at, o.terms_version, o.subscription_started_at, o.subscription_renews_at,
            sp.name AS plan_name, sp.monthly_price_mzn::float8 AS monthly_price_mzn, sp.events_limit,
            sp.description AS plan_description, sp.features AS plan_features
     FROM organizations o
     JOIN user_roles ur ON ur.organization_id = o.id
     LEFT JOIN subscription_plans sp ON sp.code = o.plan_code
     WHERE ur.user_id = $1 AND ur.role IN ('promoter_owner','promoter_staff')
     ORDER BY ur.created_at LIMIT 1`,
    [userId]
  );
  return r[0] || null;
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const p = staff(req, res);
      if (!p) return;
      const [organization, info] = await Promise.all([promoterOrg(p.uid), getFeesAndPlans()]);
      return json(res, 200, { organization, ...info });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Metodo nao permitido' });
    const p = staff(req, res, ['promoter_owner', 'promoter_staff']);
    if (!p) return;
    const b = req.body || {};
    if (b.action === 'accept_terms') {
      const org = await promoterOrg(p.uid);
      if (!org) return json(res, 404, { error: 'promoter_not_found', code: 'promoter_not_found' });
      if (b.accept_terms !== true) return json(res, 400, { error: 'terms_required', code: 'terms_required' });
      await q(`UPDATE organizations SET terms_accepted_at = now(), terms_version = $2 WHERE id = $1`, [org.id, TERMS_VERSION]);
      await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, 'terms_accept', 'organizations', $2, $3::jsonb)`,
        [p.uid, org.id, JSON.stringify({ terms_version: TERMS_VERSION })]);
      return json(res, 200, { ok: true, organization: await promoterOrg(p.uid) });
    }
    if (b.action === 'select_plan') {
      const pOwner = staff(req, res, ['promoter_owner']);
      if (!pOwner) return;
      const org = await promoterOrg(p.uid);
      if (!org) return json(res, 404, { error: 'promoter_not_found', code: 'promoter_not_found' });
      if (org.status !== 'approved') return json(res, 403, { error: 'A organização ainda não foi aprovada.', code: 'org_not_approved' });
      const plan = await q(`SELECT code, name, monthly_price_mzn::float8 AS monthly_price_mzn FROM subscription_plans WHERE code = $1 AND active`, [String(b.plan_code || '')]);
      if (!plan.length || plan[0].code === 'trial') return json(res, 400, { error: 'Plano inválido.', code: 'invalid_action' });
      await q(
        `UPDATE organizations SET plan_code = $2, plan_status = 'active',
           subscription_started_at = COALESCE(subscription_started_at, now()),
           subscription_renews_at = now() + interval '1 month'
         WHERE id = $1`,
        [org.id, plan[0].code]
      );
      await q(`INSERT INTO audit_log (actor_id, action, entity, entity_id, after) VALUES ($1, 'plan_select', 'organizations', $2, $3::jsonb)`,
        [p.uid, org.id, JSON.stringify(plan[0])]);
      return json(res, 200, { ok: true, organization: await promoterOrg(p.uid) });
    }
    json(res, 400, { error: 'invalid_action', code: 'invalid_action' });
  } catch (e) { fail(res, e); }
}
