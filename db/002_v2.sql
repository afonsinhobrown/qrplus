-- v2: login da equipa (PIN), cartoes, recarga em numerario e vendas no bar. Executar depois de schema.sql.
ALTER TABLE users ADD COLUMN pin_hash text, ADD COLUMN pin_fails int NOT NULL DEFAULT 0, ADD COLUMN pin_locked_until timestamptz;

CREATE FUNCTION ensure_account(p_kind text, p_org uuid, p_event uuid, p_card uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; z uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  FOR i IN 1..2 LOOP
    SELECT id INTO v FROM ledger_accounts WHERE kind = p_kind AND COALESCE(organization_id, z) = COALESCE(p_org, z) AND COALESCE(event_id, z) = COALESCE(p_event, z) AND COALESCE(card_id, z) = COALESCE(p_card, z);
    IF v IS NOT NULL THEN RETURN v; END IF;
    INSERT INTO ledger_accounts (kind, organization_id, event_id, card_id) VALUES (p_kind, p_org, p_event, p_card) ON CONFLICT DO NOTHING;
  END LOOP;
  RAISE EXCEPTION 'could not create ledger account';
END $$;

CREATE FUNCTION wallet_balance(p_card uuid) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(sum(le.amount), 0) FROM cards c JOIN ledger_entries le ON le.account_id = c.wallet_account_id WHERE c.id = p_card $$;

CREATE FUNCTION issue_card(p_event uuid, p_number text, p_operator uuid, p_phone text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE cid uuid := gen_random_uuid(); acc uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM events WHERE id = p_event AND cashless_enabled AND status IN ('published','live')) THEN RAISE EXCEPTION 'event_unavailable'; END IF;
  INSERT INTO cards (id, card_number, event_id, phone, status, price_paid, issued_by) VALUES (cid, p_number, p_event, p_phone, 'active', get_param('card_price', p_event), p_operator);
  acc := ensure_account('customer_wallet', NULL, p_event, cid);
  UPDATE cards SET wallet_account_id = acc WHERE id = cid;
  RETURN cid;
END $$;

CREATE FUNCTION cash_topup(p_event uuid, p_number text, p_amount numeric, p_operator uuid, p_device uuid, p_idem text) RETURNS TABLE (out_balance numeric, out_debt numeric) LANGUAGE plpgsql AS $$
DECLARE c cards%ROWTYPE; fee numeric; tx uuid; plat uuid;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  SELECT * INTO c FROM cards WHERE card_number = p_number FOR UPDATE;
  IF c.id IS NULL OR c.event_id <> p_event THEN RAISE EXCEPTION 'card_not_found'; END IF;
  IF c.status <> 'active' THEN RAISE EXCEPTION 'card_not_active'; END IF;
  IF p_idem IS NULL OR NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = p_idem) THEN
    fee := round(p_amount * get_param('card_topup_fee_pct', p_event) / 100, 2);
    SELECT id INTO plat FROM organizations WHERE kind = 'platform_owner' LIMIT 1;
    INSERT INTO ledger_transactions (kind, event_id, description, idempotency_key, created_by) VALUES ('card_topup_cash', p_event, 'Recarga em numerario', p_idem, p_operator) RETURNING id INTO tx;
    INSERT INTO cash_debts (event_id, operator_id, device_id, card_id, topup_amount, fee_amount, ledger_transaction_id) VALUES (p_event, p_operator, p_device, c.id, p_amount, fee, tx);
    INSERT INTO ledger_entries (transaction_id, account_id, amount) VALUES (tx, c.wallet_account_id, p_amount), (tx, ensure_account('cash_receivable', NULL, p_event, NULL), -(p_amount + fee));
    IF fee > 0 THEN INSERT INTO ledger_entries (transaction_id, account_id, amount) VALUES (tx, ensure_account('tecno_revenue', plat, p_event, NULL), fee); END IF;
  END IF;
  RETURN QUERY SELECT wallet_balance(c.id), COALESCE((SELECT sum(d.amount_due - d.amount_paid) FROM cash_debts d WHERE d.event_id = p_event AND d.status <> 'settled'), 0);
END $$;

CREATE FUNCTION pos_sale(p_event uuid, p_point uuid, p_number text, p_items jsonb, p_operator uuid, p_device uuid, p_ref text) RETURNS TABLE (out_sale_id uuid, out_total numeric, out_balance numeric) LANGUAGE plpgsql AS $$
DECLARE c cards%ROWTYPE; tot numeric; n_req int; n_ok int; bal numeric; tx uuid; sid uuid; org uuid; cid uuid;
BEGIN
  IF p_ref IS NOT NULL THEN
    SELECT s.id, s.total, s.card_id INTO sid, tot, cid FROM pos_sales s WHERE s.offline_ref = p_ref;
    IF sid IS NOT NULL THEN RETURN QUERY SELECT sid, tot, wallet_balance(cid); RETURN; END IF;
  END IF;
  SELECT * INTO c FROM cards WHERE card_number = p_number FOR UPDATE;
  IF c.id IS NULL OR c.event_id <> p_event THEN RAISE EXCEPTION 'card_not_found'; END IF;
  IF c.status <> 'active' THEN RAISE EXCEPTION 'card_not_active'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pos_points WHERE id = p_point AND event_id = p_event) THEN RAISE EXCEPTION 'point_not_found'; END IF;
  n_req := jsonb_array_length(p_items);
  IF n_req = 0 OR (SELECT count(DISTINCT x.product_id) FROM jsonb_to_recordset(p_items) AS x(product_id uuid, qty int)) <> n_req THEN RAISE EXCEPTION 'invalid_items'; END IF;
  SELECT count(*), COALESCE(sum(p.price * x.qty), 0) INTO n_ok, tot FROM jsonb_to_recordset(p_items) AS x(product_id uuid, qty int) JOIN products p ON p.id = x.product_id AND p.pos_point_id = p_point AND p.active WHERE x.qty > 0;
  IF n_ok <> n_req OR tot <= 0 THEN RAISE EXCEPTION 'invalid_items'; END IF;
  UPDATE products p SET stock = p.stock - x.qty FROM jsonb_to_recordset(p_items) AS x(product_id uuid, qty int) WHERE p.id = x.product_id AND p.stock IS NOT NULL;
  IF EXISTS (SELECT 1 FROM products WHERE pos_point_id = p_point AND stock < 0) THEN RAISE EXCEPTION 'out_of_stock'; END IF;
  bal := wallet_balance(c.id);
  IF bal < tot THEN RAISE EXCEPTION 'insufficient_balance'; END IF;
  SELECT organization_id INTO org FROM events WHERE id = p_event;
  INSERT INTO ledger_transactions (kind, event_id, description, created_by) VALUES ('pos_sale', p_event, 'Venda no bar', p_operator) RETURNING id INTO tx;
  INSERT INTO ledger_entries (transaction_id, account_id, amount) VALUES (tx, c.wallet_account_id, -tot), (tx, ensure_account('promoter_balance', org, p_event, NULL), tot);
  sid := gen_random_uuid();
  INSERT INTO pos_sales (id, event_id, pos_point_id, device_id, operator_id, card_id, total, offline_ref, ledger_transaction_id) VALUES (sid, p_event, p_point, p_device, p_operator, c.id, tot, p_ref, tx);
  INSERT INTO pos_sale_items (sale_id, product_id, product_name, unit_price, quantity, line_total) SELECT sid, p.id, p.name, p.price, x.qty, p.price * x.qty FROM jsonb_to_recordset(p_items) AS x(product_id uuid, qty int) JOIN products p ON p.id = x.product_id;
  RETURN QUERY SELECT sid, tot, bal - tot;
END $$;

-- Dados de demonstracao: operador (PIN 626906, TROCAR) e bar com produtos
INSERT INTO users (full_name, phone, pin_hash) VALUES ('Operador Demo', '+258840000000', '7624aab3b281fa417873ad0809c3ac2e:fd32f2a040e4b6637b4e8b4e8935463709d604a443e43813c6217bb67e842857');
INSERT INTO user_roles (user_id, organization_id, role) SELECT u.id, o.id, 'pos_operator' FROM users u, organizations o WHERE u.phone = '+258840000000' AND o.name = 'Nova Era Entretenimento';
INSERT INTO pos_points (event_id, name, kind) SELECT id, 'Bar Principal', 'bar' FROM events WHERE slug = 'noite-nova-era';
INSERT INTO products (pos_point_id, name, price) SELECT p.id, v.n, v.pr FROM pos_points p, (VALUES ('Cerveja', 80), ('Refrigerante', 50), ('Agua', 30), ('Petisco', 120)) AS v(n, pr) WHERE p.name = 'Bar Principal';
