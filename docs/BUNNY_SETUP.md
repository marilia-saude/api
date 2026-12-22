# Bunny Storage — Arquivos MM (hospedar / buscar / editar / excluir)

Provider: `API/src/providers/bunny.ts` · Tabela: `API/src/domain/schemas/tb_arquivos.ts` · Rotas: `API/src/modules/arquivos/` · Montado em `/api/v1/arquivos`.

## 1. Configuração `.env` (API)

```env
BUNNY_STORAGE_ZONE=marialia-saude
BUNNY_STORAGE_PASSWORD=sua-senha-da-storage-zone
BUNNY_STORAGE_ENDPOINT=https://storage.bunnycdn.com
BUNNY_CDN_URL=https://storage.seu-dominio.com.br
# Opcional (quando BUNNY_STORAGE_ENDPOINT estiver vazio):
# BUNNY_REGION=br|ny|sg|uk|se...
```

- `BUNNY_STORAGE_ENDPOINT` aceita com ou sem `/<zone>` e com ou sem barra final; o provider também normaliza `bunnycdn.com` para o host real da Storage API (`storage.bunnycdn.com`).
- Aliases legados ainda aceitos: `BUNNY_API_KEY` (senha) e `BUNNY_PULL_ZONE` (CDN).
- Sem `BUNNY_STORAGE_ZONE`/`BUNNY_STORAGE_PASSWORD`, as rotas de arquivos respondem `503` e o restante da API continua subindo.
- `BUNNY_CDN_URL` deve ser a base pública da Pull Zone **sem** `/<zone>` (ex.: `https://storage.mariliameirelessm.com.br`). Sem ela, `cdnUrl` cai para a URL direta.

## 2. Organização na Storage Zone

```
<ENVIRONMENT>/<medicoId>/<pacienteId>/<id16>.<extensao>
ex.: DEVELOP/2d802e93-.../ef7d2c01-.../1Zjkw0FhGLlYpp3M.pdf
```

- `ENVIRONMENT` vem do `.env` (ex.: `DEVELOP`, `PRODUCTION`).
- O nome do objeto é um **id alfanumérico aleatório de 16 caracteres** + apenas a extensão original.
- O nome original exibido ao usuário fica só no banco (`nomeOriginal`).

## 3. Tabela de controle `tb_arquivos`

| Campo | Descrição |
|---|---|
| `id` | id alfanumérico de 16 caracteres (mesmo nome-base do objeto) |
| `userId` | tenant dono do registro (isolamento padrão do projeto) |
| `ambiente` | `ENVIRONMENT` no momento do upload |
| `medicoId`, `pacienteId` | vínculos validados na coleção `tb_medicos`/`tb_pacientes` do mesmo `userId` |
| `prontuarioId` | opcional |
| `tipo` | tipo/categoria do arquivo (ex.: `exame`, `laudo`, `guia`, `documento`) |
| `nomeOriginal`, `extensao`, `contentType`, `tamanho` | dados do arquivo enviado |
| `hospital` | opcional, pesquisável (case-insensitive) |
| `data` | data do documento (usada nos filtros de período; padrão = agora) |
| `observacoes` | opcional |
| `path` | caminho relativo na zone (ex.: `DEVELOP/<medicoId>/<pacienteId>/<id>.pdf`) |
| `cdnUrl` | URL pública via Pull Zone/CDN |
| `directUrl` | URL direta da Storage API (exige `AccessKey` = `BUNNY_STORAGE_PASSWORD`) |
| `createdAt`, `updatedAt` | timestamps |

Índices: `userId + ambiente + data`, `userId + medicoId + data`, `userId + pacienteId + data`, `userId + hospital + data`, `userId + prontuarioId`, `userId + ambiente + tipo`.

## 4. Endpoints (todos com `Authorization: Bearer <token>`)

| Método | Rota | Uso |
|---|---|---|
| `POST` | `/arquivos` | Upload. Body: `base64`, `nomeOriginal`, `tipo`, `medicoId`, `pacienteId`, opcionais `prontuarioId`, `hospital`, `data`, `observacoes`, `contentType` |
| `GET` | `/arquivos` | Busca/listagem com filtros e paginação |
| `GET` | `/arquivos/:id` | Metadados completos (inclui `cdnUrl` e `directUrl`) |
| `GET` | `/arquivos/:id/download` | Baixa o conteúdo pelo servidor (`Content-Disposition: attachment`) |
| `PUT` / `PATCH` | `/arquivos/:id` | Edita metadados (`tipo`, `hospital`, `data`, `observacoes`, `prontuarioId`, `nomeOriginal`, `medicoId`, `pacienteId`) e, opcionalmente, conteúdo (`base64`, `contentType`). Trocar `nomeOriginal` de extensão move o objeto na Bunny. |
| `DELETE` | `/arquivos/:id` | Exclui o objeto na Bunny e o registro na tabela |

### Filtros de `GET /arquivos`

- `medicoId`, `pacienteId`, `prontuarioId` (id exato)
- `medico` / `medicoNome`, `paciente` / `pacienteNome` (busca por nome, case-insensitive, ou id)
- `hospital` (contém, case-insensitive)
- `tipo` (exato, case-insensitive)
- `dataInicio` / `dataFim` (aliases `dataDe`/`dataAte`, `de`/`ate`) — ISO ou `YYYY-MM-DD`, inclusivo nos dias
- `search` / `q` (nome original, observações, hospital, tipo)
- `ambiente` (padrão: `ENVIRONMENT` atual; use `*` para todos)
- `page` (padrão 1) e `limit` (padrão 100, máx. 500) — total no header `X-Total-Count`

Resposta padrão do modelo: `{ success: true, data: ... }`; erros: `{ success: false, message: ... }`.

### Exemplo de upload (FRONT)

```ts
const base64 = await new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1])
  reader.onerror = reject
  reader.readAsDataURL(file)
})

const enviado = await api.arquivos.upload({
  nomeOriginal: file.name,
  contentType: file.type || 'application/octet-stream',
  base64,
  tipo: 'exame',
  medicoId,
  pacienteId,
  hospital: 'Hospital São Lucas',
  data: '2026-12-22',
  observacoes: 'pedido inicial',
})
// enviado.cdnUrl / enviado.directUrl / enviado.id / enviado.path
```

Extensões permitidas: `pdf, png, jpg, jpeg, webp, gif, bmp, tif, tiff, heic, heif, csv, xlsx, xls, doc, docx, odt, ods, odp, ppt, pptx, txt, mp4, webm, mp3, zip`.
Limite do envio direto: ~8 MB por arquivo (JSON `base64`; `server.ts` usa limite de 12 MB).

## 5. Teste real

```bash
cd API
npx tsx scripts/testar-arquivos.ts
```

O script cria usuário/médico/paciente temporários, faz upload real na Bunny, valida Storage API e CDN, testa filtros/busca, isolamento entre usuários, download, edição de metadados, troca de extensão (move), substituição de conteúdo, validações e exclusão, e limpa todos os dados temporários.
