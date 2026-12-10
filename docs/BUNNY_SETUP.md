# Bunny Storage — Arquivos MM (enviar / editar / excluir)

Provider: `API/src/providers/bunny.ts` · Rotas: `API/src/modules/arquivos/` · Montado em `/api/v1/arquivos`.

## 1. Criar na Bunny (uma vez)

1. **Storage Zone** (ex.: `mm-arquivos`), região próxima (ex.: `br` ou vazio = Falkenstein).
2. Anote a **senha** (FTP & API Password) → `BUNNY_API_KEY`.
3. **Pull Zone** (CDN) apontando para a Storage Zone → `BUNNY_PULL_ZONE` (ex.: `https://mm-cdn.b-cdn.net`).

## 2. Configurar `.env` (API)

```env
BUNNY_STORAGE_ZONE=mm-arquivos
BUNNY_API_KEY=sua-senha-da-storage-zone
BUNNY_REGION=
BUNNY_PULL_ZONE=https://mm-cdn.b-cdn.net
BUNNY_BASE_PATH=mm
```

Sem essas vars, `GET/POST/PUT/DELETE /arquivos` responde `503` (armazenamento não configurado) — a API continua subindo normalmente (Mongoose + resto).

## 3. Endpoints (todos com `Authorization: Bearer <token>`)

| Método | Rota | Uso |
|---|---|---|
| `GET` | `/arquivos?prefix=pasta` | Listar |
| `POST` | `/arquivos` `{ nome, pasta?, contentType?, base64 }` | Enviar |
| `PUT` | `/arquivos?path=...` `{ novoNome?, novaPasta?, base64?, contentType? }` | Editar (renomear/mover e/ou trocar conteúdo — PUT no mesmo path sobrescreve) |
| `DELETE` | `/arquivos?path=...` | Excluir |

Extensões permitidas: `pdf, png, jpg, jpeg, webp, gif, csv, xlsx, xls, doc, docx, txt, mp4, webm, mp3`.
Limite do envio direto: ~6,7 MB (base64). Para arquivos maiores, subir o `express.json({ limit })` no `server.ts` ou fracionar no FRONT.

Exemplo (FRONT):

```ts
// file -> base64
const base64 = await new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1])
  reader.onerror = reject
  reader.readAsDataURL(file)
})
const enviado = await api.arquivos.upload({ nome: file.name, pasta: 'guias', contentType: file.type, base64 })
// editar nome: await api.arquivos.update(enviado.path, { novoNome: 'guia-123.pdf' })
// excluir: await api.arquivos.remove(enviado.path)
```

## 4. Arquivos do provider

- `src/providers/bunny.ts` — `uploadBuffer`, `deleteObject`, `renameObject`, `downloadBuffer`, `listObjects`, `publicUrl`, `sanitizePath`, `isBunnyConfigured`.
- `src/modules/arquivos/arquivoController.ts` — validação (extensão, tamanho, path) + envelope `{ success, data }` padrão do modelo.
- `src/modules/arquivos/arquivoRouter.ts` — `GET/POST/PUT/DELETE /` com `authMiddleware`.
