# Nova Era Plataforma

Plataforma de eventos: venda de bilhetes (PaySuite), QR, controlo de acesso, cartões recarregáveis, bares/lojas, taxas configuráveis e relatórios.

## Estrutura
- `public/index.html` site público real (venda de bilhetes, página de retorno com QR)
- `public/staff.html` app real da equipa (porta, caixa e bar, relatório); login por PIN
- `public/prototipo.html` protótipo visual com TODAS as secções (porta, cartão e bar, relatórios, taxas). Dados simulados.
- `api/` funções serverless: `event`, `checkout`, `order`, `webhook`, `scan`
- `db/schema.sql` esquema completo da base de dados (Postgres/Neon); `db/seed_demo.sql` evento de demonstração

## Variáveis de ambiente (Vercel)
- `DATABASE_URL` ligação Neon
- `PAYSUITE_API_TOKEN` token da PaySuite (em falta até ser adicionado)
- `PAYSUITE_API_URL` por defeito `https://paysuite.tech/api/v1`
- `SCAN_API_KEY` chave técnica da API de leitura na porta
- `SESSION_SECRET` segredo das sessões da equipa

## Ligar ao GitHub
1. Cria um repositório vazio e faz push destes ficheiros (a raiz do repositório é a raiz do projecto).
2. No Vercel: projecto `nova-era-plataforma` > Settings > Git > Connect Git Repository.

## Estado
Feito: app da equipa, login, cartões, bar, recarga em numerário, relatório, base de dados completa, taxas configuráveis, loja pública, checkout, webhook, bilhetes com QR, leitura na porta (API).
Por fazer: login e perfis, painéis (Tecnoincubadora, Nova Era, promotor), API de cartões/bar/dívidas/payouts, app de scan com câmara, app de tablet offline, lançamentos no livro-razão, e-mail/SMS/WhatsApp.
