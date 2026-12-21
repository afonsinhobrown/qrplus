-- v3: QR+ / Nova Era — funcionalidades pendentes (sem PaySuite)
-- Executar depois de db/002_v2.sql.

-- ===== Facturacao, IVA e dados do comprador =====
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_number text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_nuit text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_name text;
CREATE UNIQUE INDEX IF NOT EXISTS orders_invoice_number_uq ON orders (invoice_number) WHERE invoice_number IS NOT NULL;
CREATE SEQUENCE IF NOT EXISTS invoice_seq START 1;

CREATE OR REPLACE FUNCTION assign_invoice_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'paid' AND NEW.invoice_number IS NULL THEN
    NEW.invoice_number := 'QR+' || to_char(now(), 'YYYYMM') || '-' || lpad(nextval('invoice_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS orders_invoice_trg ON orders;
CREATE TRIGGER orders_invoice_trg BEFORE INSERT OR UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION assign_invoice_number();

INSERT INTO fee_parameters (key, value, unit, description)
SELECT 'vat_pct', 16, 'percent', 'IVA incluido em Mocambique (%)'
WHERE NOT EXISTS (SELECT 1 FROM fee_parameters WHERE key = 'vat_pct');

-- ===== Notificacoes (fila de envio: e-mail, SMS, WhatsApp) =====
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  recipient text NOT NULL,
  subject text,
  body text NOT NULL,
  ticket_id uuid REFERENCES tickets(id),
  order_id uuid REFERENCES orders(id),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS notifications_status_idx ON notifications (status, created_at);

-- ===== Ambito de utilizadores por evento =====
CREATE TABLE IF NOT EXISTS user_event_scopes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_id)
);

CREATE OR REPLACE FUNCTION user_event_allowed(p_user uuid, p_event uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM user_event_scopes WHERE user_id = p_user)
      OR EXISTS (SELECT 1 FROM user_event_scopes WHERE user_id = p_user AND event_id = p_event)
$$;

-- ===== Livro-razao: venda de bilhetes =====
CREATE OR REPLACE FUNCTION post_ticket_sale_ledger(p_order uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  o orders%ROWTYPE; v_tx uuid; v_key text; v_plat uuid; v_field uuid; v_org uuid;
  v_pf numeric; v_nf numeric; v_net numeric; v_cf numeric;
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order;
  IF o.id IS NULL OR o.status NOT IN ('paid','partially_refunded') THEN RETURN; END IF;
  v_key := 'order:' || p_order::text;
  IF EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = v_key) THEN RETURN; END IF;
  SELECT COALESCE(sum(platform_fee), 0), COALESCE(sum(novaera_fee), 0), COALESCE(sum(promoter_net), 0)
    INTO v_pf, v_nf, v_net FROM order_items WHERE order_id = p_order;
  v_cf := o.customer_fee;
  IF (v_pf + v_nf + v_net + v_cf) = 0 THEN RETURN; END IF;
  SELECT id INTO v_plat FROM organizations WHERE kind = 'platform_owner' LIMIT 1;
  SELECT id INTO v_field FROM organizations WHERE kind = 'field_operator' LIMIT 1;
  SELECT organization_id INTO v_org FROM events WHERE id = o.event_id;
  INSERT INTO ledger_transactions (kind, event_id, description, external_ref, idempotency_key)
    VALUES ('ticket_sale', o.event_id, 'Venda de bilhetes ' || COALESCE(o.invoice_number, p_order::text), p_order::text, v_key)
    RETURNING id INTO v_tx;
  INSERT INTO ledger_entries (transaction_id, account_id, amount)
    VALUES (v_tx, ensure_account('paysuite_clearing', NULL, o.event_id, NULL), -(v_pf + v_nf + v_net + v_cf));
  IF v_pf <> 0 THEN
    INSERT INTO ledger_entries (transaction_id, account_id, amount)
      VALUES (v_tx, ensure_account('tecno_revenue', v_plat, o.event_id, NULL), v_pf);
  END IF;
  IF v_nf <> 0 THEN
    INSERT INTO ledger_entries (transaction_id, account_id, amount)
      VALUES (v_tx, ensure_account('novaera_revenue', v_field, o.event_id, NULL), v_nf);
  END IF;
  IF v_net <> 0 THEN
    INSERT INTO ledger_entries (transaction_id, account_id, amount)
      VALUES (v_tx, ensure_account('promoter_balance', v_org, o.event_id, NULL), v_net);
  END IF;
  IF v_cf <> 0 THEN
    INSERT INTO ledger_entries (transaction_id, account_id, amount)
      VALUES (v_tx, ensure_account('customer_fee_pool', NULL, o.event_id, NULL), v_cf);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION trg_order_paid_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('paid','partially_refunded') THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM post_ticket_sale_ledger(NEW.id);
    ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM post_ticket_sale_ledger(NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS orders_paid_ledger_trg ON orders;
CREATE TRIGGER orders_paid_ledger_trg AFTER INSERT OR UPDATE OF status ON orders FOR EACH ROW EXECUTE FUNCTION trg_order_paid_ledger();

-- Lancar no livro-razao as encomendas ja pagas antes desta migracao (idempotente)
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT id FROM orders WHERE status IN ('paid','partially_refunded') LOOP
    PERFORM post_ticket_sale_ledger(r.id);
  END LOOP;
END $$;

-- ===== Cartoes: bloquear, substituir, transferir saldo =====
CREATE OR REPLACE FUNCTION block_card(p_event uuid, p_number text, p_operator uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c cards%ROWTYPE;
BEGIN
  SELECT * INTO c FROM cards WHERE card_number = p_number AND event_id = p_event FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'card_not_found'; END IF;
  IF c.status <> 'active' THEN RAISE EXCEPTION 'card_not_active'; END IF;
  UPDATE cards SET status = 'blocked', blocked_at = now() WHERE id = c.id;
  INSERT INTO audit_log (actor_id, action, entity, entity_id, after)
    VALUES (p_operator, 'block_card', 'cards', c.id::text, jsonb_build_object('card_number', c.card_number));
  RETURN c.id;
END $$;

CREATE OR REPLACE FUNCTION replace_card(p_event uuid, p_old text, p_new text, p_operator uuid)
RETURNS TABLE (out_card_id uuid, out_balance numeric) LANGUAGE plpgsql AS $$
DECLARE old_c cards%ROWTYPE; new_id uuid; bal numeric; tx uuid; new_acc uuid;
BEGIN
  SELECT * INTO old_c FROM cards WHERE card_number = p_old AND event_id = p_event FOR UPDATE;
  IF old_c.id IS NULL THEN RAISE EXCEPTION 'card_not_found'; END IF;
  IF old_c.status NOT IN ('active','blocked') THEN RAISE EXCEPTION 'card_not_active'; END IF;
  IF EXISTS (SELECT 1 FROM cards WHERE card_number = p_new) THEN RAISE EXCEPTION 'duplicate key'; END IF;
  bal := wallet_balance(old_c.id);
  new_id := issue_card(p_event, p_new, p_operator, old_c.phone);
  SELECT wallet_account_id INTO new_acc FROM cards WHERE id = new_id;
  IF bal > 0 THEN
    INSERT INTO ledger_transactions (kind, event_id, description, idempotency_key, created_by)
      VALUES ('adjustment', p_event, 'Substituicao de cartao ' || p_old || ' -> ' || p_new,
              'replace:' || old_c.id::text || ':' || new_id::text, p_operator)
      RETURNING id INTO tx;
    INSERT INTO ledger_entries (transaction_id, account_id, amount)
      VALUES (tx, old_c.wallet_account_id, -bal), (tx, new_acc, bal);
  END IF;
  UPDATE cards SET status = 'blocked', blocked_at = now(), replaced_by = new_id WHERE id = old_c.id;
  INSERT INTO audit_log (actor_id, action, entity, entity_id, after)
    VALUES (p_operator, 'replace_card', 'cards', new_id::text,
            jsonb_build_object('old_card', old_c.card_number, 'new_card', p_new, 'balance', bal));
  RETURN QUERY SELECT new_id, wallet_balance(new_id);
END $$;

CREATE OR REPLACE FUNCTION transfer_card_balance(p_event uuid, p_from text, p_to text, p_amount numeric, p_operator uuid, p_idem text DEFAULT NULL)
RETURNS TABLE (out_from_balance numeric, out_to_balance numeric) LANGUAGE plpgsql AS $$
DECLARE c1 cards%ROWTYPE; c2 cards%ROWTYPE; b1 numeric; tx uuid; key text;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  SELECT * INTO c1 FROM cards WHERE card_number = p_from AND event_id = p_event FOR UPDATE;
  IF c1.id IS NULL THEN RAISE EXCEPTION 'card_not_found'; END IF;
  SELECT * INTO c2 FROM cards WHERE card_number = p_to AND event_id = p_event FOR UPDATE;
  IF c2.id IS NULL THEN RAISE EXCEPTION 'card_not_found'; END IF;
  IF c1.id = c2.id THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  key := COALESCE(p_idem, 'transfer:' || gen_random_uuid()::text);
  IF EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = key) THEN
    RETURN QUERY SELECT wallet_balance(c1.id), wallet_balance(c2.id); RETURN;
  END IF;
  IF c1.status <> 'active' OR c2.status <> 'active' THEN RAISE EXCEPTION 'card_not_active'; END IF;
  b1 := wallet_balance(c1.id);
  IF b1 < p_amount THEN RAISE EXCEPTION 'insufficient_balance'; END IF;
  INSERT INTO ledger_transactions (kind, event_id, description, idempotency_key, created_by)
    VALUES ('adjustment', p_event, 'Transferencia de saldo ' || p_from || ' -> ' || p_to, key, p_operator)
    RETURNING id INTO tx;
  INSERT INTO ledger_entries (transaction_id, account_id, amount)
    VALUES (tx, c1.wallet_account_id, -p_amount), (tx, c2.wallet_account_id, p_amount);
  INSERT INTO audit_log (actor_id, action, entity, entity_id, after)
    VALUES (p_operator, 'transfer_card_balance', 'cards', c1.id::text,
            jsonb_build_object('from', p_from, 'to', p_to, 'amount', p_amount));
  RETURN QUERY SELECT wallet_balance(c1.id), wallet_balance(c2.id);
END $$;

-- ===== Transferencia de bilhetes =====
CREATE OR REPLACE FUNCTION transfer_ticket(p_code text, p_to_user uuid, p_price numeric DEFAULT 0) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE t tickets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM tickets WHERE code = p_code FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'ticket_not_found'; END IF;
  IF t.status <> 'valid' THEN RAISE EXCEPTION 'ticket_not_transferable'; END IF;
  IF t.owner_user_id = p_to_user THEN RAISE EXCEPTION 'invalid_transfer'; END IF;
  INSERT INTO ticket_transfers (ticket_id, from_user_id, to_user_id, price)
    VALUES (t.id, t.owner_user_id, p_to_user, COALESCE(p_price, 0));
  UPDATE tickets SET owner_user_id = p_to_user, transfer_count = transfer_count + 1 WHERE id = t.id;
  RETURN t.id;
END $$;

-- ===== Reembolsos, cancelamento e adiamento de eventos =====
CREATE OR REPLACE FUNCTION request_event_refunds(p_event uuid, p_mode text, p_reason text, p_actor uuid) RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  IF p_mode NOT IN ('cancel','postpone') THEN RAISE EXCEPTION 'invalid_action'; END IF;
  IF NOT EXISTS (SELECT 1 FROM events WHERE id = p_event) THEN RAISE EXCEPTION 'event_not_found'; END IF;
  UPDATE events SET status = CASE WHEN p_mode = 'cancel' THEN 'cancelled' ELSE 'postponed' END, updated_at = now() WHERE id = p_event;
  IF p_mode = 'cancel' THEN
    UPDATE tickets SET status = 'cancelled' WHERE event_id = p_event AND status = 'valid';
  END IF;
  INSERT INTO refunds (kind, order_id, amount, fee_retained, reason, requested_by)
    SELECT CASE WHEN p_mode = 'cancel' THEN 'event_cancelled' ELSE 'ticket' END, o.id, o.total_paid, 0, p_reason, p_actor
    FROM orders o
    WHERE o.event_id = p_event AND o.status IN ('paid','partially_refunded')
      AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id AND r.status IN ('requested','approved','paid'));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION request_card_refund(p_event uuid, p_number text, p_actor uuid DEFAULT NULL, p_reason text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c cards%ROWTYPE; bal numeric; fee numeric; amt numeric; ev events%ROWTYPE; rid uuid;
BEGIN
  SELECT * INTO ev FROM events WHERE id = p_event;
  IF ev.id IS NULL THEN RAISE EXCEPTION 'event_not_found'; END IF;
  SELECT * INTO c FROM cards WHERE card_number = p_number AND event_id = p_event FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'card_not_found'; END IF;
  IF c.status NOT IN ('active','blocked') THEN RAISE EXCEPTION 'card_not_active'; END IF;
  IF now() > COALESCE(ev.ends_at, ev.starts_at) + make_interval(days => get_param('refund_window_days', p_event)::int) THEN RAISE EXCEPTION 'refund_window_closed'; END IF;
  bal := wallet_balance(c.id);
  IF bal < get_param('refund_min_balance', p_event) THEN RAISE EXCEPTION 'below_refund_minimum'; END IF;
  fee := least(bal, greatest(get_param('refund_fee_min', p_event), round(bal * get_param('refund_fee_pct', p_event) / 100, 2)));
  amt := bal - fee;
  INSERT INTO refunds (kind, card_id, amount, fee_retained, reason, requested_by)
    VALUES ('card_balance', c.id, amt, fee, p_reason, p_actor) RETURNING id INTO rid;
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION approve_refund(p_refund uuid, p_actor uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r refunds%ROWTYPE; o orders%ROWTYPE; c cards%ROWTYPE; ratio numeric; v_tx uuid;
  v_pf numeric; v_nf numeric; v_net numeric; v_cf numeric; v_plat uuid; v_field uuid; v_org uuid; v_bal numeric;
BEGIN
  SELECT * INTO r FROM refunds WHERE id = p_refund FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'refund_not_found'; END IF;
  IF r.status <> 'requested' THEN RAISE EXCEPTION 'refund_not_requested'; END IF;
  UPDATE refunds SET status = 'approved', processed_at = now() WHERE id = p_refund;
  IF r.order_id IS NOT NULL THEN
    SELECT * INTO o FROM orders WHERE id = r.order_id FOR UPDATE;
    IF o.id IS NOT NULL AND o.status IN ('paid','partially_refunded') THEN
      ratio := least(1, CASE WHEN o.total_paid > 0 THEN r.amount / o.total_paid ELSE 1 END);
      SELECT COALESCE(sum(platform_fee),0), COALESCE(sum(novaera_fee),0), COALESCE(sum(promoter_net),0)
        INTO v_pf, v_nf, v_net FROM order_items WHERE order_id = o.id;
      v_cf := o.customer_fee * ratio;
      IF r.amount > 0 AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = 'refund:' || p_refund::text) THEN
        SELECT id INTO v_plat FROM organizations WHERE kind = 'platform_owner' LIMIT 1;
        SELECT id INTO v_field FROM organizations WHERE kind = 'field_operator' LIMIT 1;
        SELECT organization_id INTO v_org FROM events WHERE id = o.event_id;
        INSERT INTO ledger_transactions (kind, event_id, description, external_ref, idempotency_key, created_by)
          VALUES ('refund', o.event_id, 'Reembolso ' || p_refund::text, o.id::text, 'refund:' || p_refund::text, p_actor)
          RETURNING id INTO v_tx;
        INSERT INTO ledger_entries (transaction_id, account_id, amount)
          VALUES (v_tx, ensure_account('paysuite_clearing', NULL, o.event_id, NULL), r.amount);
        IF v_pf * ratio <> 0 THEN
          INSERT INTO ledger_entries (transaction_id, account_id, amount)
            VALUES (v_tx, ensure_account('tecno_revenue', v_plat, o.event_id, NULL), -v_pf * ratio);
        END IF;
        IF v_nf * ratio <> 0 THEN
          INSERT INTO ledger_entries (transaction_id, account_id, amount)
            VALUES (v_tx, ensure_account('novaera_revenue', v_field, o.event_id, NULL), -v_nf * ratio);
        END IF;
        IF v_net * ratio <> 0 THEN
          INSERT INTO ledger_entries (transaction_id, account_id, amount)
            VALUES (v_tx, ensure_account('promoter_balance', v_org, o.event_id, NULL), -v_net * ratio);
        END IF;
        IF v_cf <> 0 THEN
          INSERT INTO ledger_entries (transaction_id, account_id, amount)
            VALUES (v_tx, ensure_account('customer_fee_pool', NULL, o.event_id, NULL), -v_cf);
        END IF;
      END IF;
      UPDATE orders SET status = CASE WHEN r.amount >= o.total_paid THEN 'refunded' ELSE 'partially_refunded' END WHERE id = o.id;
      UPDATE tickets SET status = 'refunded'
        WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = o.id) AND status NOT IN ('used','refunded');
    END IF;
  ELSIF r.card_id IS NOT NULL AND r.kind = 'card_balance' THEN
    SELECT * INTO c FROM cards WHERE id = r.card_id FOR UPDATE;
    IF c.id IS NOT NULL THEN
      v_bal := wallet_balance(c.id);
      IF v_bal >= r.amount + r.fee_retained THEN
        IF NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = 'refund:' || p_refund::text) THEN
          SELECT id INTO v_plat FROM organizations WHERE kind = 'platform_owner' LIMIT 1;
          INSERT INTO ledger_transactions (kind, event_id, description, external_ref, idempotency_key, created_by)
            VALUES ('refund', c.event_id, 'Reembolso de saldo ' || c.card_number, c.id::text, 'refund:' || p_refund::text, p_actor)
            RETURNING id INTO v_tx;
          INSERT INTO ledger_entries (transaction_id, account_id, amount)
            VALUES (v_tx, c.wallet_account_id, -(r.amount + r.fee_retained)),
                   (v_tx, ensure_account('refund_liability', NULL, c.event_id, NULL), r.amount);
          IF r.fee_retained <> 0 THEN
            INSERT INTO ledger_entries (transaction_id, account_id, amount)
              VALUES (v_tx, ensure_account('tecno_revenue', v_plat, c.event_id, NULL), r.fee_retained);
          END IF;
        END IF;
        UPDATE cards SET status = 'refunded' WHERE id = c.id;
      END IF;
    END IF;
  END IF;
END $$;

-- ===== Equipa: administrador demo e PIN do operador demo =====
-- Operador demo: novo PIN 482915 (substitui o 626906)
UPDATE users SET pin_hash = '769116ed5637c398d21e92fdcf749a18:3971269312d7623d0882db40068d460956abc84692a466404862f3c37e2c0c7e'
  WHERE phone = '+258840000000';
INSERT INTO users (full_name, phone, pin_hash)
  SELECT 'Admin Demo', '+258840000001', '9f0fd7899fa6f75b1ea6568671414c81:cb444a1fad5ec48c9b744d39c1a4553790346f37ae469dbe8843bf4ec07c13f0'
  WHERE NOT EXISTS (SELECT 1 FROM users WHERE phone = '+258840000001');
INSERT INTO user_roles (user_id, organization_id, role)
  SELECT u.id, o.id, 'tecno_admin' FROM users u, organizations o
  WHERE u.phone = '+258840000001' AND o.kind = 'platform_owner'
    AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'tecno_admin');
