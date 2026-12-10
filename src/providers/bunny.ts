import { env } from '../config/env.ts'

/**
 * Provider Bunny Storage — enviar / editar / excluir arquivos.
 * Mesma semântica dos demais providers do modelo (mongoose, email):
 * funções puras, erro claro, sem acoplar ao Express.
 *
 * Config (.env): BUNNY_STORAGE_ZONE, BUNNY_API_KEY, BUNNY_REGION (opcional),
 * BUNNY_PULL_ZONE (base pública do CDN), BUNNY_BASE_PATH (pasta raiz opcional).
 *
 * Referência: https://docs.bunny.net/reference/storage-api
 */

export function isBunnyConfigured(): boolean {
  return Boolean(env.BUNNY_STORAGE_ZONE && env.BUNNY_API_KEY)
}

function storageHost(): string {
  return env.BUNNY_REGION ? `https://${env.BUNNY_REGION}.bunnycdn.com` : 'https://storage.bunnycdn.com'
}

/** Remove ../, barra inicial e caracteres perigosos; mantém pastas com /. */
export function sanitizePath(raw: string): string {
  const parts = String(raw || '')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.replace(/[^a-zA-Z0-9._\-+()[\] ]/g, '_'))
    .filter((p) => p !== '.' && p !== '..')
  const base = env.BUNNY_BASE_PATH ? sanitizeSegment(env.BUNNY_BASE_PATH) : ''
  const joined = parts.join('/')
  const full = base && joined ? `${base}/${joined}` : base || joined
  if (!full) throw new Error('Caminho do arquivo inválido.')
  if (full.length > 512) throw new Error('Caminho do arquivo muito longo.')
  return full
}

function sanitizeSegment(raw: string): string {
  return String(raw || '')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.replace(/[^a-zA-Z0-9._\-+()[\] ]/g, '_'))
    .filter((p) => p !== '.' && p !== '..')
    .join('/')
}

export function storageUrl(path: string): string {
  return `${storageHost()}/${env.BUNNY_STORAGE_ZONE}/${sanitizePath(path)}`
}

/** URL pública via Pull Zone (CDN). Sem PULL_ZONE, retorna a URL de storage (privada). */
export function publicUrl(path: string): string {
  const clean = sanitizePath(path)
  if (!env.BUNNY_PULL_ZONE) return storageUrl(clean)
  return `${env.BUNNY_PULL_ZONE}/${clean}`
}

function requireConfigured(): void {
  if (!isBunnyConfigured()) {
    throw new Error('Bunny não configurada. Defina BUNNY_STORAGE_ZONE e BUNNY_API_KEY no .env.')
  }
}

async function assertOk(response: Response, action: string): Promise<void> {
  if (response.ok) return
  const body = await response.text().catch(() => '')
  if (response.status === 401 || response.status === 403) {
    throw new Error('Bunny recusou a credencial (verifique BUNNY_API_KEY e a Storage Zone).')
  }
  if (response.status === 404) {
    throw new Error(`Arquivo não encontrado na Bunny (${action}).`)
  }
  throw new Error(`Bunny falhou em ${action}: HTTP ${response.status}${body ? ` — ${body.slice(0, 200)}` : ''}`)
}

/** Enviar (ou sobrescrever, que é o "editar conteúdo"). */
export async function uploadBuffer(
  path: string,
  data: Buffer,
  contentType = 'application/octet-stream',
): Promise<{ path: string; url: string; bytes: number }> {
  requireConfigured()
  const clean = sanitizePath(path)
  const response = await fetch(storageUrl(clean), {
    method: 'PUT',
    headers: { AccessKey: env.BUNNY_API_KEY, 'Content-Type': contentType },
    body: data,
  })
  await assertOk(response, 'enviar arquivo')
  return { path: clean, url: publicUrl(clean), bytes: data.length }
}

/** Excluir. */
export async function deleteObject(path: string): Promise<{ path: string }> {
  requireConfigured()
  const clean = sanitizePath(path)
  const response = await fetch(storageUrl(clean), {
    method: 'DELETE',
    headers: { AccessKey: env.BUNNY_API_KEY },
  })
  await assertOk(response, 'excluir arquivo')
  return { path: clean }
}

/** Baixar conteúdo (usado no renomear/editar por troca de nome). */
export async function downloadBuffer(path: string): Promise<{ data: Buffer; contentType: string }> {
  requireConfigured()
  const clean = sanitizePath(path)
  const response = await fetch(storageUrl(clean), {
    method: 'GET',
    headers: { AccessKey: env.BUNNY_API_KEY },
  })
  await assertOk(response, 'ler arquivo')
  const arrayBuffer = await response.arrayBuffer()
  return {
    data: Buffer.from(arrayBuffer),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  }
}

/**
 * Editar por renomeação: copia o conteúdo para o novo caminho e apaga o antigo.
 * Edição de conteúdo = chamar uploadBuffer() no mesmo path (sobrescreve).
 */
export async function renameObject(from: string, to: string): Promise<{ from: string; to: string; url: string }> {
  requireConfigured()
  const source = sanitizePath(from)
  const target = sanitizePath(to)
  if (source === target) return { from: source, to: target, url: publicUrl(target) }
  const { data, contentType } = await downloadBuffer(source)
  await uploadBuffer(target, data, contentType)
  await deleteObject(source)
  return { from: source, to: target, url: publicUrl(target) }
}

export interface BunnyEntry {
  fileName: string
  path: string
  isDirectory: boolean
  size: number
  lastChanged?: string | undefined
}

/** Listar arquivos de um prefixo (pasta). Retorna paths relativos à base. */
export async function listObjects(prefix = ''): Promise<BunnyEntry[]> {
  requireConfigured()
  const cleanPrefix = prefix ? sanitizePath(prefix) : env.BUNNY_BASE_PATH
  const url = cleanPrefix
    ? `${storageHost()}/${env.BUNNY_STORAGE_ZONE}/${cleanPrefix}/`
    : `${storageHost()}/${env.BUNNY_STORAGE_ZONE}/`
  const response = await fetch(url, { headers: { AccessKey: env.BUNNY_API_KEY } })
  await assertOk(response, 'listar arquivos')
  const items = (await response.json().catch(() => [])) as Array<{
    FileName?: string
    ObjectName?: string
    IsDirectory?: boolean
    Length?: number
    LastChanged?: string
  }>
  const base = env.BUNNY_BASE_PATH ? `${env.BUNNY_BASE_PATH}/` : ''
  return items.map((item) => {
    const fileName = item.ObjectName ?? item.FileName ?? ''
    const path = cleanPrefix ? `${cleanPrefix}/${fileName}`.replace(/^\/+/, '') : `${base}${fileName}`.replace(/^\/+/, '')
    return {
      fileName,
      path,
      isDirectory: Boolean(item.IsDirectory),
      size: Number(item.Length ?? 0),
      lastChanged: item.LastChanged,
    }
  })
}
