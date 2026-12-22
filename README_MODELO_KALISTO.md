# Kalisto — API

API enxuta do **Kalisto**: autenticação, dados financeiros brutos e curadoria de conteúdo.
Todos os cálculos (saldo, gráficos, simulações, projeções, 50-30-20, exportações) acontecem no
navegador. A API não guarda arquivos e não processa extratos.

## Stack

- Node.js + TypeScript (ESM, executado com `tsx`)
- Express 5
- MongoDB + Mongoose
- JWT (7 dias) + bcrypt
- E-mail transacional via Resend **ou** SMTP (opcional em desenvolvimento)

## Rodar

```bash
npm install
cp .env.example .env
# edite MONGO_URI (ou MONGO_URL/USER/PASSWORD), JWT_KEY e FRONT_URL
npm run dev
```

- API: `http://localhost:2222/api/v1`
- Healthcheck: `http://localhost:2222/health`

### Variáveis principais

| Variável | Uso |
| --- | --- |
| `PORT` | Porta da API (padrão `2222`) |
| `JWT_KEY` | Segredo dos tokens (obrigatório em produção) |
| `MONGO_URI` | URI completa do MongoDB. Alternativa: `MONGO_URL`, `MONGO_USER`, `MONGO_PASSWORD`, `MONGO_ENVIRONMENT` |
| `FRONT_URL` | URL pública do front (usada no link de recuperação e como origem CORS padrão) |
| `CORS_ORIGINS` | Origens extras separadas por vírgula. Use `CORS_ORIGINS=*` para liberar qualquer origem. Em produção, `mmgestao.com.br`, `mm-front.vercel.app` e `mariliameirelessm.com.br` já são liberados automaticamente |
| `ADMIN_EMAILS` | E-mails que sempre recebem tipo admin (padrão: `pedroorf@gmail.com`). O cadastro público nunca cria admin |
| `ADMIN_STRICT` | `true` rebaixa qualquer admin fora de `ADMIN_EMAILS` |
| `EMAIL_PROVIDER` | `resend` para usar a API do Resend |
| `RESEND_API_KEY` | Chave do Resend |
| `EMAIL_FROM` | Remetente verificado (ex.: `Kalisto <no-reply@seudominio.com>`) |
| `SMTP_*` | Alternativa ao Resend (host, porta, usuário, senha, remetente) |
| `PAYMENT_WEBHOOK_SECRET` | Segredo do webhook de pagamento (`x-webhook-secret`). Sem ele, o webhook só funciona fora de produção |

Sem provedor de e-mail configurado em desenvolvimento, o endpoint de recuperação devolve o
`resetUrl` na resposta e imprime no console — suficiente para testar o fluxo.

## Scripts

```bash
npm run dev        # tsx watch
npm run typecheck  # tsc --noEmit
npm test           # testes dos helpers (node --test)
npm run build      # tsc
npm start          # node dist/server.js
```

## Contrato de resposta

Sucesso:

```json
{ "success": true, "data": { } }
```

Erro:

```json
{ "success": false, "message": "Descrição do erro" }
```

Autenticação: `Authorization: Bearer <token>`. O token carrega `{ sub, type }` e todo acesso é
filtrado por `user_id` no servidor.

## Endpoints

Base: `/api/v1`

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/auth/register` | Cria conta `inactive` no Free e envia link de confirmação (30 min) |
| POST | `/auth/verify-email` | Ativa a conta pelo código do link e retorna `{ token, user }` |
| POST | `/auth/resend-verification` | Reenvia o link (resposta genérica, sem revelar contas) |
| POST | `/auth/login` | Retorna `{ token, user }`; bloqueia conta não confirmada/inativa/bloqueada |
| POST | `/auth/forgot-password` | Gera token de 1h e envia e-mail |
| POST | `/auth/reset-password` | Redefine a senha |
| GET | `/users/me` | Perfil autenticado |
| PUT | `/users/me` | Atualiza nome |
| PUT | `/users/me/password` | Troca a senha (só a nova: a sessão já autentica) |
| DELETE | `/users/me` | Remove a conta e os dados financeiros |
| GET/POST | `/categories` | Lista/cria categorias (com grupo 50-30-20) |
| PUT/DELETE | `/categories/:categoryId` | Atualiza/remove (bloqueia se estiver em uso) |
| GET/POST | `/transactions` | Lista com filtros (`month`, `startDate`, `endDate`, `type`, `categoryId`, `status`, `search`) e cria |
| PUT/DELETE | `/transactions/:transactionId` | Atualiza/remove |
| PATCH | `/transactions/:transactionId/status` | Alterna `paid`/`pending` |
| POST | `/transactions/batch` | Importação em lote de até 1000 itens |
| GET/POST | `/budgets` | Lista (opcional `?month=YYYY-MM`) e cria teto mensal ou recorrente |
| PUT/DELETE | `/budgets/:budgetId` | Atualiza/remove |
| GET/POST | `/goals` | Lista/cria metas |
| PUT/DELETE | `/goals/:goalId` | Atualiza/remove (desvincula projetos) |
| GET/POST | `/projects` | Lista (com tarefas) e cria projetos |
| PUT/DELETE | `/projects/:projectId` | Atualiza/remove |
| POST | `/projects/:projectId/tasks` | Cria tarefa |
| PUT/DELETE | `/projects/:projectId/tasks/:taskId` | Atualiza/remove tarefa |
| GET | `/library/books` | Requer login + recurso `library` |
| POST/PUT/DELETE | `/library/books[/:bookId]` | Requer `admin` |
| GET | `/library/videos` | Requer login + recurso `videos` |
| POST/PUT/DELETE | `/library/videos[/:videoId]` | Requer `admin` |
| GET | `/catalog/plans` | Planos ativos (`free`, `basic`, `pro`, customizados). Admin usa `?all=1` |
| GET | `/plan/resources` | Catálogo de recursos (chave + rótulo) |
| GET | `/plan/access` | Plano e recursos efetivos do usuário logado |
| POST | `/plan/expire` | Requer `admin`: verifica assinaturas vencidas agora |
| POST | `/plan/expire-cron` | Cron externo autenticado por `x-webhook-secret` |
| POST/PUT/DELETE | `/catalog/plans[/:planId]` | Requer `admin`: CRUD de planos e recursos; com usuários, o delete arquiva |
| GET | `/catalog/products` | Requer login + recurso `store`; `owned`/`accessUrl` apenas para quem comprou |
| GET | `/catalog/products/:slug` | Requer login + recurso `store` |
| POST/PUT/DELETE | `/catalog/products[/:productId]` | Requer `admin` (serviços com pedidos são desativados, não apagados) |
| GET/POST | `/orders` | Pedidos do próprio usuário e criação de pedido |
| PATCH | `/orders/:orderId/cancel` | Cancela pedido pendente |
| GET | `/orders/admin/all?status=` | Requer `admin`: todos os pedidos com nome/e-mail |
| PATCH | `/orders/:orderId/status` | Requer `admin`: `pending`, `paid`, `canceled`, `refunded` |
| GET | `/users` | Requer `admin`: lista de contas com `type`, `plan` e `status` |
| POST | `/users` | Requer `admin`: cria conta com nome, e-mail, senha, `type`, plano e status |
| PUT | `/users/:userId` | Requer `admin`: atualiza nome, e-mail, senha (opcional), `type`, plano e status |
| PATCH | `/users/:userId/plan` | Requer `admin`: muda o plano e marca a concessão manual |
| PATCH | `/users/:userId/password` | Requer `admin`: redefine a senha (suporte/emergência) |
| PATCH | `/users/:userId/status` | Requer `admin`: ativa (`active`), inativa (`inactive`) ou bloqueia (`blocked`) |
| GET | `/export/capabilities` | Diz se o usuário pode exportar e qual o plano atual |
| GET | `/export/all` | Exportação completa (requer Basic ou Pro); o FRONT gera PDF/CSV |
| POST | `/webhooks/payments/:provider` | Webhook normalizado de assinatura/pagamento (idempotente) |
| GET | `/webhooks/payments/events` | Requer `admin`: últimos eventos recebidos |
| GET | `/integrations/selic` | SGS 432 (BCB) |
| GET | `/integrations/cdi` | SGS 4389 (BCB) |
| GET | `/integrations/ipca` | SGS 433 (BCB), últimos 12 meses |
| GET | `/integrations/currency?pairs=USD-BRL,EUR-BRL` | AwesomeAPI |
| GET | `/integrations/holidays/:year` | BrasilAPI |

Integrações usam cache em memória para não sobrecarregar as fontes públicas.

## Planos e exportação

Documentação completa da administração, banco, recursos e webhooks: [`docs/ADMINISTRACAO.md`](docs/ADMINISTRACAO.md).

- Níveis vendidos: `free`, `basic` e `pro` (além de planos customizados criados no painel). `plus` é o nome antigo do Basic e é migrado automaticamente para `basic` no boot.
- Cada plano tem um mapa `resources` (lançamentos, orçamentos, metas, projetos, simuladores,
  projeções, biblioteca, vídeos, loja e exportação). O admin liga/desliga no painel.
- A proteção é dupla: o botão/tela do FRONT fica bloqueado e a rota da API responde `403` para
  quem não tem o recurso. A checagem lê o banco, não o JWT.
- Usuário tem `type` (`admin`/`user`). **Admin não paga plano** e tem todos os recursos liberados;
  webhook e rotina de expiração não rebaixam admin.
- Assinatura paga vencida: o usuário volta aos recursos do **Free** (continua usando a plataforma,
  perde só os extras). A rotina `expireOverdueSubscriptions()` roda no boot e a cada 24h em servidor
  fixo; `POST /plan/expire` (admin) ou `/plan/expire-cron` (segredo) disparam manualmente.
- Assinaturas: `tb_subscriptions` guarda provedor, id externo, plano, status e período.
  `tb_webhookEvents` garante idempotência por `(provider, providerEventId)`.
- Administração de usuários: o admin cria/edita contas, escolhe o tipo (`admin`/`user`), redefine a
  senha (suporte), troca o plano, ativa/desativa. Conta desativada não loga e o token antigo é recusado
  no `authMiddleware`.
- Webhook normalizado:

```json
{
  "eventId": "evt_123",
  "type": "subscription.activated",
  "email": "cliente@exemplo.com",
  "plan": "basic",
  "currentPeriodStart": "2026-12-08T00:00:00.000Z",
  "currentPeriodEnd": "2027-01-08T00:00:00.000Z",
  "externalSubscriptionId": "sub_123"
}
```

Tipos aceitos: `subscription.activated`, `subscription.renewed`, `payment.succeeded`,
`subscription.canceled`, `subscription.expired`, `subscription.revoked`, `payment.refunded` e
`payment.chargeback`.

Para um provedor real (PerfectPay, Cakto, Stripe), traduza o payload dele para o formato acima
antes de chamar o endpoint — ou adicione um adaptador em `modules/webhooks`.


## Estrutura

```
src/
  config/          env, CORS
  constants/       planAccess (free/basic/pro, recursos e defaults)
  domain/schemas/  tb_users, tb_categories, tb_transactions, tb_budgets,
                   tb_goals, tb_projects, tb_tasks, tb_books, tb_videos,
                   tb_plans, tb_products, tb_orders, tb_subscriptions,
                   tb_webhookEvents
  helpers/         http (respostas, validação), email (Resend/SMTP)
  middleware/      JWT + status do usuário e requireAdmin
  modules/         auth, users, categories, transactions, budgets, goals,
                   projects, library, catalog, orders, integrations,
                   plans, export, webhooks
  providers/       conexão Mongoose
  router.ts        monta /api/v1
  server.ts        app Express + listen local
docs/              ADMINISTRACAO.md (planos, recursos, usuários e webhook)
tests/             testes dos helpers
```

## Deploy

`vercel.json` já aponta todas as rotas para `src/server.ts` (serverless). Configure as
variáveis de ambiente no painel da Vercel e mantenha `FRONT_URL`/`CORS_ORIGINS` com o domínio
do front. Os domínios oficiais já entram como origem permitida mesmo sem `CORS_ORIGINS`.

> **Importante:** cadastro público cria sempre um usuário comum (Free). Para ter acesso à
> gestão, o e-mail precisa estar em `ADMIN_EMAILS` (padrão `pedroorf@gmail.com`) ou ser
> promovido pelo painel de um admin existente.
