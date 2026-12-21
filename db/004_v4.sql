-- v4: planos de adesao, trial de 1 evento, termos e declaracao do organizador
-- Executar depois de db/003_v3.sql.

CREATE TABLE IF NOT EXISTS subscription_plans (
  code text PRIMARY KEY,
  name text NOT NULL,
  monthly_price_mzn numeric(14,2) NOT NULL DEFAULT 0 CHECK (monthly_price_mzn >= 0),
  events_limit int CHECK (events_limit IS NULL OR events_limit > 0),
  description text,
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO subscription_plans (code, name, monthly_price_mzn, events_limit, description, features, sort_order) VALUES
  ('trial', 'Trial', 0, 1, 'Testa a plataforma com 1 evento gratuito.',
   '["1 evento incluído","Portal do promotor","Taxas por bilhete aplicáveis"]'::jsonb, 0),
  ('base', 'Promotor', 1500, NULL, 'Subscrição mensal para promotores activos.',
   '["Eventos ilimitados","Portal do promotor","Relatórios e exportações","Vendas online com PaySuite"]'::jsonb, 1),
  ('pro', 'Promotor Pro', 3500, NULL, 'Para promotores com vários eventos e necessidades avançadas.',
   '["Tudo do plano Promotor","Promoções avançadas","Apoio prioritário"]'::jsonb, 2)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS plan_code text REFERENCES subscription_plans(code);
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS plan_status text NOT NULL DEFAULT 'active';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS trial_events_used int NOT NULL DEFAULT 0;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS terms_version text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS subscription_started_at timestamptz;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS subscription_renews_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_plan_status_chk') THEN
    ALTER TABLE organizations ADD CONSTRAINT organizations_plan_status_chk CHECK (plan_status IN ('trial','active','past_due','cancelled'));
  END IF;
END $$;
UPDATE organizations SET plan_code = 'trial', plan_status = 'trial' WHERE kind = 'promoter' AND plan_code IS NULL;

ALTER TABLE events ADD COLUMN IF NOT EXISTS organizer_declaration_at timestamptz;
ALTER TABLE events ADD COLUMN IF NOT EXISTS organizer_declaration_by uuid REFERENCES users(id);

-- Promotor demo (plano trial, aprovado, PIN 615284) para testes rapidos
INSERT INTO organizations (kind, name, nuit, legal_rep_name, legal_rep_doc, payout_account, contact_phone, status, approved_by, approved_at, plan_code, plan_status, trial_events_used, terms_accepted_at, terms_version)
SELECT 'promoter', 'Promotor Demo', 'DEMO-NUIT-001', 'Promotor Demo', 'DEMO-BI-001', 'DEMO-PAYOUT-001', '+258840000002', 'approved',
       (SELECT id FROM users WHERE phone = '+258840000001' LIMIT 1), now(), 'trial', 'trial', 0, now(), '2026-12-v1'
WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE name = 'Promotor Demo');

INSERT INTO users (full_name, phone, pin_hash)
SELECT 'Promotor Demo', '+258840000002', '6f3e93bc34fcc4f67c8c3de22c297423:59a2eaf50edb0658689d0a10cd05b277f97d9ce8f8e51b6ad987e7a57166d599'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE phone = '+258840000002');

INSERT INTO user_roles (user_id, organization_id, role)
SELECT u.id, o.id, 'promoter_owner' FROM users u, organizations o
WHERE u.phone = '+258840000002' AND o.name = 'Promotor Demo'
  AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.organization_id = o.id AND ur.role = 'promoter_owner');
