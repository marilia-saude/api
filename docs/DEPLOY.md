# Deploy / build em produção (API)

O projeto usa **Yarn 1.22.22** fixado em `package.json` (`packageManager`) e o
`yarn.lock` é versionado. O `.yarnrc.yml` fixa `nodeLinker: node-modules` para
que `node dist/server.js` (PM2) sempre encontre as dependências em
`node_modules` — nunca use PnP/Yarn 4 neste projeto.

## Deploy normal (servidor)

```bash
cd ~/apps/marilia-api
git pull origin main
yarn install
yarn build
pm2 restart marilia-api --update-env
pm2 save
```

`yarn install` já usa o `yarn.lock` versionado; `--frozen-lockfile` é opcional
(apenas para CI/garantir que o lockfile não seja alterado).

> **Não apague `yarn.lock`**: ele é versionado no Git. Se ele for removido por
> engano: `git checkout -- yarn.lock` e rode `yarn install` novamente.

## Build limpo (só quando precisar)

Se `node_modules` estiver corrompido ou vier de uma instalação antiga com PnP:

```bash
cd ~/apps/marilia-api
rm -rf node_modules .pnp.cjs .pnp.loader.mjs .yarn package-lock.json
yarn install
yarn build
pm2 restart marilia-api --update-env
pm2 save
```

- `yarn --version` deve mostrar `1.22.22` (o Corepack respeita o `packageManager`).
- Não commitar `.pnp.*`, `.yarn/`, `node_modules/` nem `dist/`.
- Erros como `Cannot find package 'express' imported from dist/server.js` indicam
  que o `node_modules` foi removido pelo PnP do Yarn 4: rode o build limpo acima.

## Primeira instalação / troubleshooting

```bash
corepack enable
corepack prepare yarn@1.22.22 --activate
cd ~/apps/marilia-api
yarn --version      # 1.22.22
yarn install
yarn build
```

Se houver um commit local não publicado no servidor (ex.: `chore: wip` com
`.pnp.cjs`), descarte antes de atualizar:

```bash
git fetch origin
git reset --hard origin/main
git pull origin main
```

## Variáveis de ambiente

O `.env` fica no servidor (`~/apps/marilia-api/.env`) e não é versionado.

### CORS / acesso do front

- Para liberar qualquer origem (acesso live, sem bloqueio de CORS): no `.env` do
  servidor, ajuste `CORS_ORIGINS=*` e reinicie a API.
- `FRONT_URL` continua sendo a URL pública do front (usada nos links de e-mail);
  não precisa colocar `*` nele.
- Com o código atualizado, os domínios `mariliameirelessm.com.br` e
  `www.mariliameirelessm.com.br` também já são liberados por padrão em produção,
  mesmo sem `CORS_ORIGINS=*`.
- Depois de alterar o `.env`: `pm2 restart marilia-api --update-env && pm2 save`.

## Criar/atualizar usuário admin em produção

```bash
cd ~/apps/marilia-api
npx tsx scripts/criar-usuario.ts 'email@exemplo.com' 'SenhaForte@123' admin active 'Nome do Admin'
```

O script é idempotente: cria a conta se não existir ou atualiza senha/papel/status
se o e-mail já existir. Contas admin são criadas com `emailVerified: true`,
`status: active`, plano `pro`, `manualAccess: true` e `planSource: admin`, então
não são rebaixadas pela migração automática quando `ADMIN_STRICT=false`.

Se `ADMIN_STRICT=true` no `.env`, adicione o e-mail em `ADMIN_EMAILS` (lista
separada por vírgula) e reinicie com `pm2 restart marilia-api --update-env`;
caso contrário o admin será rebaixado a `user` no próximo boot.
