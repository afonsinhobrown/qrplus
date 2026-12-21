# QR+ Nova Era — Plataforma

Plataforma de eventos: venda de bilhetes (PaySuite), QR, controlo de acesso, cartões recarregáveis, bares/lojas, taxas configuráveis, livro-razão, promoções, payouts, reembolsos e painéis de gestão.

## Páginas
- `public/index.html` — bilheteira pública (landing **QR+ Nova Era**), checkout, página de retorno com QR, partilha por WhatsApp/E-mail/SMS e factura/IVA.
- `public/card.html` — página do cliente para consultar saldo e movimentos do cartão.
- `public/staff.html` — app da equipa: porta (câmara/código, com fila offline), caixa e bar, cartões (emitir, saldo, recarga, bloquear, substituir, transferir), relatório (CSV/PDF), vendas offline.
- `public/admin.html` — painel QR+ / Tecnoincubadora: relatório, promotores, equipa/perfis/âmbito, promoções com simulador, payouts e reembolsos/cancelamentos.
- `public/promotor.html` — registo público de promotor e portal do promotor (eventos e submissão de novos eventos).
- `public/prototipo.html` — protótipo visual com todas as secções (dados simulados).

## Base de dados (Postgres / Neon)
Executar por ordem:
1. `db/schema.sql` — esquema completo, taxas configuráveis e regras.
2. `db/002_v2.sql` — login por PIN, cartões, recarga em numerário, vendas no bar.
3. `db/003_v3.sql` — livro-razão de vendas de bilhetes, facturação/IVA, notificações, âmbito por evento, cartões (bloquear/substituir/transferir), transferência de bilhetes, reembolsos/cancelamento/adiamento, payouts e utilizadores demo.
4. `db/seed_demo.sql` — evento de demonstração (opcional).

### Credenciais demo (trocar antes de produção)
- Operador: `+258840000000`, PIN `482915` (actualizado pela migração 003).
- Admin: `+258840000001`, PIN `739204`.

## Variáveis de ambiente (Vercel)
- `DATABASE_URL` — ligação Neon
- `SESSION_SECRET` — segredo das sessões da equipa
- `SCAN_API_KEY` — chave técnica da API de leitura na porta
- PaySuite (mesmas variáveis do projecto Teka):
  - `PAYSUITE_API_TOKEN` — token Bearer da API (pagamentos online ficam 503 enquanto faltar)
  - `PAYSUITE_WEBHOOK_SECRET` — segredo `whsec_...` para validar `X-Signature` (HMAC-SHA256) em `/api/webhook`
  - `PAYSUITE_BASE_URL` — por defeito `https://paysuite.tech/api/v1`
  - `PAYSUITE_WEBHOOK_URL` — URL do webhook enviada à PaySuite, ex.: `https://<domínio>/api/webhook`
  - `PAYSUITE_RECONCILE_INTERVAL_MS` — intervalo de reconciliação (por defeito `60000`)
  - `PAYSUITE_TIMEOUT` — timeout HTTP em segundos (por defeito `20`)
  - `PAYSUITE_RETURN_URL` — URL público base para `return_url` (opcional)

## API (`api/`)
- Público: `event`, `checkout`, `order`, `webhook`, `card-public`, `ticket` (transferência/notificação), `orgs` (`register`).
- Equipa: `staff`, `scan`, `pos`, `card`, `report` (`?format=csv`), `ticket`.
- Gestão: `events`, `team`, `orgs`, `promo` (simulador no servidor), `payouts` (bloqueio por dívida), `refunds`.

## Vercel / GitHub
- Projecto Vercel renomeado para `qrplus`.
- Repositório: `https://github.com/afonsinhobrown/qrplus.git` (raiz do projecto = raiz do repositório).

## Por fazer (depende da PaySuite ou de decisões externas)
- Recarga online pela PaySuite, pagamento de dívida e payouts/reembolsos executados pela PaySuite (a lógica interna e o bloqueio por dívida já existem).
- Confirmar documentação PaySuite (webhook, assinatura, payouts, reembolsos) e tabela de custos.
- Envio real de e-mail/SMS/WhatsApp (fila `notifications` e partilha nativa já funcionam; falta fornecedor/credenciais).
- Hardware (cartões/pulseiras, tablets), domínio próprio, identidade visual final, revisão legal/IVA e migração para Next.js.
