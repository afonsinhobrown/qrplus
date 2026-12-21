# QR+ Nova Era — Plataforma

Plataforma de eventos: venda de bilhetes (PaySuite), QR, controlo de acesso, cartões recarregáveis, bares/lojas, taxas configuráveis, livro-razão, promoções, payouts, reembolsos e painéis de gestão.

## Páginas
- `public/index.html` — bilheteira pública (landing **QR+ Nova Era**), checkout, página de retorno com QR, partilha por WhatsApp/E-mail/SMS e factura/IVA.
- `public/card.html` — página do cliente para consultar saldo e movimentos do cartão.
- `public/staff.html` — app da equipa: porta (câmara/código, com fila offline), caixa e bar, cartões (emitir, saldo, recarga, bloquear, substituir, transferir), relatório (CSV/PDF), vendas offline.
- `public/admin.html` — painel QR+ / Tecnoincubadora: relatório, promotores, equipa/perfis/âmbito, promoções com simulador, payouts e reembolsos/cancelamentos.
- `public/promotor.html` — registo público de promotor e portal do promotor (eventos, tipos de bilhete, plano/trial e regras de custos sempre visíveis).
- `public/termos.html` — Termos e Condições da plataforma (inclui proibição de uso por terceiros não cadastrados, planos, trial de 1 evento e taxas).
- `public/dossier.html` — dossier completo do evento (financeiro, bilhetes, encomendas, portas, bar/POS, cartões, dívidas, payouts, reembolsos, promoções e livro-razão) com impressão/PDF e exportação CSV; acessível ao admin e ao promotor do evento.
- `public/prototipo.html` — protótipo visual com todas as secções (dados simulados).

## Base de dados (Postgres / Neon)
Executar por ordem:
1. `db/schema.sql` — esquema completo, taxas configuráveis e regras.
2. `db/002_v2.sql` — login por PIN, cartões, recarga em numerário, vendas no bar.
3. `db/003_v3.sql` — livro-razão de vendas de bilhetes, facturação/IVA, notificações, âmbito por evento, cartões (bloquear/substituir/transferir), transferência de bilhetes, reembolsos/cancelamento/adiamento, payouts e utilizadores demo.
4. `db/004_v4.sql` — planos de adesão, trial de 1 evento, termos/declaração do organizador e promotor demo.
5. `db/seed_demo.sql` — evento de demonstração (opcional).

### Credenciais demo (trocar antes de produção)
- Operador: `+258840000000`, PIN `482915`.
- Admin: `+258840000001`, PIN `739204`.
- Promotor demo (trial): `+258840000002`, PIN `615284`.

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
- Planos, promotor e finanças: `plans` (público: planos, taxas e trial), `promoter` (plano/trial/regras da sessão do promotor e escolha de plano), `finance` (financeiro completo por promotor/evento), `dossier` (dossier completo do evento em JSON ou `?format=csv`).

## Planos, trial e regras
- **Trial**: 1 evento gratuito apenas; depois é obrigatória subscrição mensal (`Promotor` 1.500 MT/mês; `Promotor Pro` 3.500 MT/mês).
- Registo de promotor exige aceitação dos Termos e Condições (`/termos.html`); criação de evento exige declaração de organizador (proibido registar eventos para terceiros não cadastrados).
- Custos visíveis na landing e no portal do promotor: taxa Tecnoincubadora 10% (mín. 20 MT), taxa de serviço ao cliente 5% (máx. 150 MT), serviço QR+ 3–8% em eventos de terceiros, recarga 3%, cartão 100 MT, reembolso 10% (mín. 20 MT), IVA 16% incluído.
- Bilhetes emitidos mostram no rodapé: QR+ Nova Era (Sistema) · Tecnoincubadora · nome do promotor.

## Vercel / GitHub
- Projecto Vercel renomeado para `qrplus`.
- Repositório: `https://github.com/afonsinhobrown/qrplus.git` (raiz do projecto = raiz do repositório).

## Por fazer (depende da PaySuite ou de decisões externas)
- Recarga online pela PaySuite, pagamento de dívida e payouts/reembolsos executados pela PaySuite (a lógica interna e o bloqueio por dívida já existem).
- Confirmar documentação PaySuite (webhook, assinatura, payouts, reembolsos) e tabela de custos.
- Envio real de e-mail/SMS/WhatsApp (fila `notifications` e partilha nativa já funcionam; falta fornecedor/credenciais).
- Hardware (cartões/pulseiras, tablets), domínio próprio, identidade visual final, revisão legal/IVA e migração para Next.js.
