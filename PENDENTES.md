# Nova Era Plataforma: pendentes (actualizado em 21/12/2026)

## Feito
- Base de dados completa: promotores, eventos, bilhetes, promoções, cartões, livro-razão, dívidas, payouts, relatórios
- Taxas configuráveis, versionadas e imutáveis
- Loja pública com checkout, bilhete com QR e página de retorno (online)
- API de leitura na porta (online)
- Protótipo visual com todas as secções (public/prototipo.html, dados simulados)
- v2: login da equipa por PIN, cartões, recarga em numerário com dívida e livro-razão, vendas no bar, app da equipa e relatório real

## Estado da v2 (online e testada na base de dados)
- Migração db/002_v2.sql executada; teste de recarga, venda e livro-razão equilibrado: OK
- Online em /staff.html: login por PIN, Porta (câmara ou código), Caixa e bar (emitir cartão, saldo, recarga em numerário, cobrar no bar) e Relatório real
- Demo: telemóvel +258840000000, PIN 626906 (trocar antes de produção)
- Loja pública em / e protótipo visual em public/prototipo.html (não publicado no site)

## Pendentes do cliente
1. Adicionar `PAYSUITE_API_TOKEN` nas variáveis do Vercel
2. Enviar a documentação da PaySuite sobre webhook, payouts e reembolsos
3. Confirmar a taxa A de 10% (em vez dos 30% iniciais)
4. Escolher o nome da plataforma
5. Decidir o hardware: cartões ou pulseiras (NFC ou QR) e modelo dos tablets
6. Confirmar que a conta PaySuite que recebe o dinheiro é a da Tecnoincubadora
7. Pedir à PaySuite a tabela de custos por transacção
8. Criar o repositório no GitHub e ligá-lo ao projecto no Vercel
9. Domínio próprio e identidade visual (logotipo)
10. Trocar o PIN do operador de demonstração (626906)

## Pendentes de backend
- Lançamentos no livro-razão das vendas de bilhetes e das recargas online
- Recarga de cartão pela PaySuite (online) e pagamento da dívida pela PaySuite
- Payouts pela PaySuite, com o bloqueio por dívida
- Reembolsos, cancelamento e adiamento de eventos
- Promoções (lotes, pacotes e bónus), com simulador no servidor
- Cadastro e aprovação de promotores; gestão de equipa e perfis; âmbito do utilizador por evento
- Bloquear, substituir e transferir saldo de cartão
- Envio do bilhete por e-mail, SMS ou WhatsApp; transferência de bilhetes; facturação e IVA
- Confirmar na documentação da PaySuite os campos, a consulta de pagamento e a assinatura do webhook

## Pendentes de frontend
- Painéis da Tecnoincubadora e da Nova Era; portal do promotor
- Modo offline do scan e do tablet (a app da equipa já existe, sem offline)
- Página do cartão do cliente; exportação PDF/Excel; migração para Next.js

## Antes de produção
- Teste com pagamento real de valor mínimo; verificação da assinatura do webhook
- Limites de pedidos e segurança por perfil; domínio, cópias de segurança e monitorização
- Termos de uso e privacidade; revisão legal de saldos e reembolsos; IVA com contabilista

## Roteiro
- v2: login, cartões e bar (API) e livro-razão
- v3: painéis, relatórios reais, payouts e dívidas
- v4: scan com câmara, tablets offline, notificações, reembolsos e exportações
