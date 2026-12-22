import { env } from '../config/env.ts'

/**
 * Provider Bunny Storage — hospedar, buscar, mover e excluir arquivos.
 *
 * Config (.env):
 *   BUNNY_STORAGE_ZONE      — nome da Storage Zone (ex.: marialia-saude)
 *   BUNNY_STORAGE_PASSWORD  — senha da Storage Zone (FTP & API Password)
 *   BUNNY_STORAGE_ENDPOINT  — endpoint da Storage API. Aceita com ou sem
 *                             "/<zone>", com ou sem barra final, e normaliza
 *                             "bunnycdn.com" para o host real da API
 *                             ("storage.bunnycdn.com"). Vazio usa a região
 *                             (BUNNY_REGION) ou Frankfurt (storage.bunnycdn.com).
 *   BUNNY_CDN_URL           — base pública da Pull Zone (sem /<zone>).
 *   BUNNY_REGION            — opcional (br, ny, sg, uk, se...).
 *
 * Aliases legados aceitos: BUNNY_API_KEY (senha) e BUNNY_PULL_ZONE (CDN).
 *
 * Referência: https://docs.bunny.net/reference/storage-api
 */

export const DEFAULT_STORAGE_ENDPOINT = 'https://storage.bunnycdn.com'

function getZone(): string {
  return env.BUNNY_STORAGE_ZONE.trim().replace(/^\/+|\/+$/g, '')
}

export function isBunnyConfigured(): boolean {
  return Boolean(getZone() && env.BUNNY_STORAGE_PASSWORD)
}

function requireConfigured(): void {
  if (!isBunnyConfigured()) {
    throw new Error(
      'Bunny não configurada. Defina BUNNY_STORAGE_ZONE e BUNNY_STORAGE_PASSWORD no .env.',
    )
  }
}

function normalizeStorageHost(hostname: string): string {
  const host = hostname.trim().toLowerCase()
  // "bunnycdn.com" é o site institucional (responde 403). A Storage API fica
  // em "storage.bunnycdn.com" (Frankfurt/DE) ou "<região>.storage.bunnycdn.com".
  if (host === 'bunnycdn.com' || host === 'www.bunnycdn.com') {
    return 'storage.bunnycdn.com'
  }
  return hostname.trim()
}

/**
 * Normaliza a base da Storage API:
 *  - aceita http(s):// ou host puro;
 *  - remove barra final;
 *  - remove "/<zone>" do final, caso o endpoint já venha com a zona;
 *  - corrige bunnycdn.com -> storage.bunnycdn.com;
 *  - sem valor: usa BUNNY_REGION ou Frankfurt (storage.bunnycdn.com).
 */
export function normalizeStorageEndpoint(raw: string = env.BUNNY_STORAGE_ENDPOINT): string {
  const zone = getZone()
  let value = String(raw || '').trim()

  if (!value) {
    const region = env.BUNNY_REGION.trim().toLowerCase()
    value = region ? `https://${region}.storage.bunnycdn.com` : DEFAULT_STORAGE_ENDPOINT
  }
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('BUNNY_STORAGE_ENDPOINT inválido.')
  }

  url.hostname = normalizeStorageHost(url.hostname)
  url.search = ''
  url.hash = ''

  let pathname = url.pathname.replace(/\/+$/g, '')
  if (zone && pathname.toLowerCase() === `/${zone.toLowerCase()}`) pathname = ''
  url.pathname = pathname

  return url.toString().replace(/\/+$/g, '')
}

/** Normaliza a base pública do CDN/Pull Zone (sem barra final e sem /<zone>). */
export function normalizeCdnBase(raw: string = env.BUNNY_CDN_URL): string {
  const zone = getZone()
  let value = String(raw || '').trim()
  if (!value) return ''
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  value = value.replace(/\/+$/g, '')
  if (zone && value.toLowerCase().endsWith(`/${zone.toLowerCase()}`)) {
    value = value.slice(0, -(zone.length + 1))
  }
  return value
}

/** Remove ../, barra inicial e caracteres perigosos; mantém pastas com /. */
export function sanitizePath(raw: string): string {
  const parts = String(raw || '')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.replace(/[^a-zA-Z0-9._\-+()[\] ]/g, '_'))
    .filter((p) => p !== '.' && p !== '..')
  const full = parts.join('/')
  if (!full) throw new Error('Caminho do arquivo inválido.')
  if (full.length > 512) throw new Error('Caminho do arquivo muito longo.')
  return full
}

function encodePath(path: string): string {
  return sanitizePath(path)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/**
 * URL "direta" (Storage API). Aceita BUNNY_STORAGE_ENDPOINT com ou sem
 * "/<zone>" e com ou sem barra final — a zona nunca é duplicada.
 */
export function buildBunnyStorageUrl(filePath: string): string {
  const zone = getZone()
  if (!zone) throw new Error('BUNNY_STORAGE_ZONE não configurada.')
  const base = normalizeStorageEndpoint()
  return `${base}/${encodeURIComponent(zone)}/${encodePath(filePath)}`
}

export function storageUrl(filePath: string): string {
  return buildBunnyStorageUrl(filePath)
}

/**
 * URL pública via Pull Zone/CDN. Sem BUNNY_CDN_URL, retorna a URL direta
 * (a Storage API exige AccessKey para leitura).
 */
export function buildBunnyCdnUrl(filePath: string): string {
  const cdn = normalizeCdnBase()
  if (!cdn) return buildBunnyStorageUrl(filePath)
  return `${cdn}/${encodePath(filePath)}`
}

export function publicUrl(filePath: string): string {
  return buildBunnyCdnUrl(filePath)
}

async function assertOk(response: Response, action: string): Promise<void> {
  if (response.ok) return
  const body = await response.text().catch(() => '')
  if (response.status === 401 || response.status === 403) {
    throw new Error('Bunny recusou a credencial (verifique BUNNY_STORAGE_PASSWORD e a Storage Zone).')
  }
  if (response.status === 404) {
    throw new Error(`Arquivo não encontrado na Bunny (${action}).`)
  }
  throw new Error(
    `Bunny falhou em ${action}: HTTP ${response.status}${body ? ` — ${body.slice(0, 200)}` : ''}`,
  )
}

export interface BunnyUploadResult {
  path: string
  cdnUrl: string
  directUrl: string
  bytes: number
}

/** Enviar (ou sobrescrever, que é o "editar conteúdo"). */
export async function uploadBuffer(
  path: string,
  data: Buffer,
  contentType = 'application/octet-stream',
): Promise<BunnyUploadResult> {
  requireConfigured()
  const clean = sanitizePath(path)
  const response = await fetch(buildBunnyStorageUrl(clean), {
    method: 'PUT',
    headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD, 'Content-Type': contentType },
    body: data,
  })
  await assertOk(response, 'enviar arquivo')
  return {
    path: clean,
    cdnUrl: buildBunnyCdnUrl(clean),
    directUrl: buildBunnyStorageUrl(clean),
    bytes: data.length,
  }
}

/** Excluir. */
export async function deleteObject(path: string): Promise<{ path: string }> {
  requireConfigured()
  const clean = sanitizePath(path)
  const response = await fetch(buildBunnyStorageUrl(clean), {
    method: 'DELETE',
    headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD },
  })
  await assertOk(response, 'excluir arquivo')
  return { path: clean }
}

/** Baixar conteúdo (usado no download e para mover/renomear). */
export async function downloadBuffer(path: string): Promise<{ data: Buffer; contentType: string }> {
  requireConfigured()
  const clean = sanitizePath(path)
  const response = await fetch(buildBunnyStorageUrl(clean), {
    method: 'GET',
    headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD },
  })
  await assertOk(response, 'ler arquivo')
  const arrayBuffer = await response.arrayBuffer()
  return {
    data: Buffer.from(arrayBuffer),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  }
}

export interface BunnyMoveResult {
  from: string
  to: string
  cdnUrl: string
  directUrl: string
}

/** Move/renomeia copiando o conteúdo para o novo caminho e apagando o antigo. */
export async function moveObject(
  from: string,
  to: string,
  contentTypeOverride?: string,
): Promise<BunnyMoveResult> {
  requireConfigured()
  const source = sanitizePath(from)
  const target = sanitizePath(to)
  if (source === target) {
    return {
      from: source,
      to: target,
      cdnUrl: buildBunnyCdnUrl(target),
      directUrl: buildBunnyStorageUrl(target),
    }
  }
  const { data, contentType } = await downloadBuffer(source)
  await uploadBuffer(target, data, contentTypeOverride || contentType)
  await deleteObject(source)
  return {
    from: source,
    to: target,
    cdnUrl: buildBunnyCdnUrl(target),
    directUrl: buildBunnyStorageUrl(target),
  }
}

export async function renameObject(
  from: string,
  to: string,
  contentTypeOverride?: string,
): Promise<BunnyMoveResult> {
  return moveObject(from, to, contentTypeOverride)
}

export interface BunnyEntry {
  fileName: string
  path: string
  isDirectory: boolean
  size: number
  lastChanged?: string | undefined
  cdnUrl: string | null
  directUrl: string | null
}

/** Listar arquivos de um prefixo (pasta) diretamente na Storage API. */
export async function listObjects(prefix = ''): Promise<BunnyEntry[]> {
  requireConfigured()
  const cleanPrefix = prefix ? sanitizePath(prefix) : ''
  const base = normalizeStorageEndpoint()
  const zone = getZone()
  const url = cleanPrefix
    ? `${base}/${encodeURIComponent(zone)}/${encodePath(cleanPrefix)}/`
    : `${base}/${encodeURIComponent(zone)}/`
  const response = await fetch(url, {
    headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD },
  })
  await assertOk(response, 'listar arquivos')
  const items = (await response.json().catch(() => [])) as Array<{
    FileName?: string
    ObjectName?: string
    IsDirectory?: boolean
    Length?: number
    LastChanged?: string
  }>
  return items.map((item) => {
    const fileName = item.ObjectName ?? item.FileName ?? ''
    const isDirectory = Boolean(item.IsDirectory)
    const path = cleanPrefix ? `${cleanPrefix}/${fileName}` : fileName
    return {
      fileName,
      path,
      isDirectory,
      size: Number(item.Length ?? 0),
      lastChanged: item.LastChanged,
      cdnUrl: isDirectory ? null : buildBunnyCdnUrl(path),
      directUrl: isDirectory ? null : buildBunnyStorageUrl(path),
    }
  })
}
