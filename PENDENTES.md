# QR+ Nova Era — Pendentes (actualizado em 21/12/2026)

## Feito
- Marca: plataforma renomeada para **QR+ / qrplus**; landing page mostra **QR+ Nova Era**; projecto Vercel renomeado para `qrplus`.
- Base de dados completa: promotores, eventos, bilhetes, promoções, cartões, livro-razão, dívidas, payouts, relatórios
- Taxas configuráveis, versionadas e imutáveis (taxa A confirmada em 10% no esquema)
- Loja pública com checkout, bilhete com QR, página de retorno e partilha WhatsApp/E-mail/SMS (online)
- Facturação: número de factura automático (`QR+AAAAMM-000001`), nome/NUIT opcionais, IVA incluído (`vat_pct` 16%)
- API de leitura na porta (online) + fila offline no scan e vendas offline no bar
- Protótipo visual com todas as secções (`public/prototipo.html`, dados simulados)
- v2: login da equipa por PIN, cartões, recarga em numerário com dívida e livro-razão, vendas no bar, app da equipa e relatório real
- Livro-razão: lançamento automático das vendas de bilhetes pagas (trigger `post_ticket_sale_ledger`) e dos reembolsos aprovados
- Cartões: bloquear, substituir (transfere saldo) e transferir saldo entre cartões (API + app da equipa)
- Página do cartão do cliente (`public/card.html`) e exportação CSV/PDF do relatório
- Promoções: lotes (`early_bird`), códigos (`code`), pacotes (`package`) e bónus de recarga (`topup_bonus`) com simulador no servidor; checkout aplica automaticamente a melhor promoção válida
- Promotores: registo público (`public/promotor.html`), aprovação/rejeição/suspensão e portal do promotor
- Equipa: gestão de utilizadores, perfis, PIN, estado e âmbito por evento (`user_event_scopes`)
- Payouts: criação/aprovação/falha com bloqueio por dívida (`payouts_debt_gate`); marcação como pago com referência externa
- Reembolsos: pedido/aprovação/rejeição, cancelamento e adiamento de eventos, reembolso de saldo de cartão
- Transferência de bilhetes e fila de notificações (`notifications`) + partilha nativa
- Painéis QR+ / Tecnoincubadora (`public/admin.html`) e portal do promotor
- Modo offline no scan e nas vendas do bar (fila local, sincronização automática ao voltar a rede)
- PIN do operador demo alterado (novo PIN `482915`; admin demo `+258840000001` / `739204`)
- Variáveis PaySuite alinhadas com o projecto Teka (`PAYSUITE_API_TOKEN`, `PAYSUITE_WEBHOOK_SECRET`, `PAYSUITE_BASE_URL`, `PAYSUITE_WEBHOOK_URL`, `PAYSUITE_RECONCILE_INTERVAL_MS`, `PAYSUITE_TIMEOUT`, `PAYSUITE_RETURN_URL`) e validação `X-Signature` (HMAC-SHA256) no webhook
- Planos de adesão na landing page (Trial 1 evento, Promotor 1.500 MT/mês, Promotor Pro 3.500 MT/mês), trial de 1 evento aplicado no servidor, regras de custos visíveis na sessão do promotor, Termos e Condições (`/termos.html`), declaração de organizador contra uso por terceiros não cadastrados e rodapé dos bilhetes com QR+ Nova Era, Tecnoincubadora e nome do promotor
- Área financeira completa no portal do promotor e no painel admin (receitas, taxas, líquido, bares, cartões, dívidas, payouts, reembolsos e livro-razão) e dossier completo do evento (`/dossier.html`) com impressão/PDF e exportação CSV

## Estado da v2/v3 (online e testada na base de dados)
- Migrações: `db/schema.sql`, `db/002_v2.sql`; executar `db/003_v3.sql` na base existente
- Online em `/staff.html`: login por PIN, Porta (câmara ou código, offline), Caixa e bar (emitir cartão, saldo, recarga em numerário, bloquear/substituir/transferir, cobrar no bar) e Relatório real (CSV/PDF)
- Demo: telemóvel +258840000000, PIN 482915 (trocar antes de produção)
- Loja pública em `/` (QR+ Nova Era) e protótipo visual em `/prototipo.html`

## Pendentes (PaySuite — fica para depois)
1. Adicionar `PAYSUITE_API_TOKEN` nas variáveis do Vercel
2. Enviar/confirmar documentação da PaySuite sobre webhook, assinatura, payouts e reembolsos
3. Confirmar a conta PaySuite que recebe o dinheiro (Tecnoincubadora) e tabela de custos por transacção
4. Recarga de cartão pela PaySuite (online) e lançamento no livro-razão das recargas online
5. Pagamento da dívida pela PaySuite
6. Payouts executados pela PaySuite (a lógica interna e o bloqueio por dívida já estão feitos)
7. Reembolsos executados pela PaySuite (pedido/aprovação e livro-razão já estão feitos)
8. Aplicação do bónus de recarga (`topup_bonus`) quando a recarga online existir
9. Confirmar na documentação da PaySuite os campos e a consulta de pagamento (assinatura do webhook já validada com `X-Signature`, igual ao Teka)
10. Teste com pagamento real de valor mínimo; verificação da assinatura do webhook

## Pendentes do cliente / externos
1. Decidir o hardware: cartões ou pulseiras (NFC ou QR) e modelo dos tablets
2. Domínio próprio e identidade visual final (logotipo)
3. Fornecedor/credenciais para envio real de e-mail, SMS ou WhatsApp (a fila e a partilha nativa já funcionam)
4. Termos de uso e privacidade; revisão legal de saldos e reembolsos; IVA com contabilista
5. Limites de pedidos e segurança por perfil em produção; cópias de segurança e monitorização

## Roteiro
- v2: login, cartões e bar (API) e livro-razão (feito)
- v3: painéis, relatórios reais, payouts/dívidas, promoções, reembolsos, equipa, promotores, offline, cartão do cliente, exportações (feito)
- v4: integração PaySuite completa (recargas online, dívida, payouts, reembolsos, bónus), envio real de notificações, migração para Next.js
