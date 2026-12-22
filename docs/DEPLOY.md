# Deploy / build em produção (API)

O projeto usa **Yarn 1.22.22** fixado em `package.json` (`packageManager`) e o
`yarn.lock` é versionado. O `.yarnrc.yml` fixa `nodeLinker: node-modules` para
que `node dist/server.js` (PM2) sempre encontre as dependências em
`node_modules` — nunca use PnP/Yarn 4 neste projeto.

## Build limpo (servidor)

```bash
cd ~/apps/marilia-api
git fetch origin
git reset --hard origin/main
rm -rf node_modules .pnp.cjs .pnp.loader.mjs .yarn package-lock.json
yarn install --frozen-lockfile
yarn build
pm2 restart marilia-api --update-env
pm2 save
```

> **Não apague `yarn.lock`**: ele é versionado no Git. O `--frozen-lockfile`
> só valida de verdade quando o `yarn.lock` do repositório está presente.
> Se ele foi removido por engano: `git checkout -- yarn.lock` e rode
> `yarn install --frozen-lockfile` novamente.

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
yarn install --frozen-lockfile
yarn build
```

Se houver um commit local não publicado no servidor (ex.: `chore: wip` com
`.pnp.cjs`), descarte antes de atualizar:

```bash
git fetch origin
git reset --hard origin/main   # depois que a correção estiver na main
git pull origin main
```

## Variáveis de ambiente

O `.env` fica no servidor (`~/apps/marilia-api/.env`) e não é versionado.
