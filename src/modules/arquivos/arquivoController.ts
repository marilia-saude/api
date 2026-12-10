import type { Request, Response } from 'express'
import { deleteObject, isBunnyConfigured, listObjects, publicUrl, renameObject, sanitizePath, uploadBuffer } from '../../providers/bunny.ts'
import { sendData, sendError, str } from '../../helpers/http.ts'

/** Limite do corpo: server.ts usa express.json({ limit: '2mb' }); arquivos vão por base64 em chunks. */
const MAX_BASE64_CHARS = 9_000_000 // ~6,7 MB de arquivo
const ALLOWED_EXT = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif',
  'csv', 'xlsx', 'xls', 'doc', 'docx', 'txt',
  'mp4', 'webm', 'mp3',
])

function extOf(name: string): string {
  const parts = name.toLowerCase().split('.')
  return parts.length > 1 ? (parts[parts.length - 1] as string) : ''
}

function joinDir(dir: string, name: string): string {
  const cleanName = sanitizePath(name)
  if (!dir) return cleanName
  return sanitizePath(`${dir}/${cleanName}`)
}

export default class ArquivoController {
  /** GET /arquivos?prefix=pasta — lista o conteúdo da Bunny. */
  static async list(req: Request, res: Response): Promise<Response> {
    if (!isBunnyConfigured()) return sendError(res, 503, 'Armazenamento de arquivos não configurado (Bunny).')
    const prefix = str(req.query['prefix'])
    try {
      const items = await listObjects(prefix)
      return sendData(res, items.map((i) => ({ ...i, url: i.isDirectory ? null : publicUrl(i.path) })))
    } catch (error) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao listar arquivos.')
    }
  }

  /**
   * POST /arquivos — enviar.
   * body: { nome, pasta?, contentType?, base64 }
   */
  static async upload(req: Request, res: Response): Promise<Response> {
    if (!isBunnyConfigured()) return sendError(res, 503, 'Armazenamento de arquivos não configurado (Bunny).')
    const nome = str(req.body?.['nome'])
    const pasta = str(req.body?.['pasta'])
    const contentType = str(req.body?.['contentType']) || 'application/octet-stream'
    const base64 = typeof req.body?.['base64'] === 'string' ? (req.body?.['base64'] as string) : ''

    if (nome.length < 2 || nome.length > 180) return sendError(res, 400, 'Informe o nome do arquivo.')
    if (!ALLOWED_EXT.has(extOf(nome))) return sendError(res, 400, `Extensão não permitida. Use: ${[...ALLOWED_EXT].join(', ')}.`)
    if (!base64) return sendError(res, 400, 'Envie o conteúdo em base64.')
    if (base64.length > MAX_BASE64_CHARS) {
      return sendError(res, 413, 'Arquivo muito grande para envio direto. Comprima ou envie em partes.')
    }

    let data: Buffer
    try {
      data = Buffer.from(base64, 'base64')
    } catch {
      return sendError(res, 400, 'base64 inválido.')
    }
    if (data.length === 0) return sendError(res, 400, 'Arquivo vazio.')

    try {
      const path = joinDir(pasta, nome)
      const result = await uploadBuffer(path, data, contentType)
      return sendData(res, result, 201)
    } catch (error) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao enviar arquivo.')
    }
  }

  /**
   * PUT /arquivos?path=... — editar.
   * - Renomear/mover: body { novoNome } ou { novaPasta, novoNome }.
   * - Trocar conteúdo: body { base64, contentType? } (sobrescreve o mesmo path).
   * - Ambos: troca conteúdo e renomeia.
   */
  static async update(req: Request, res: Response): Promise<Response> {
    if (!isBunnyConfigured()) return sendError(res, 503, 'Armazenamento de arquivos não configurado (Bunny).')
    const current = str(req.query['path']) || str(req.body?.['path'])
    if (!current) return sendError(res, 400, 'Informe ?path= do arquivo atual.')

    const novoNome = str(req.body?.['novoNome'])
    const novaPasta = str(req.body?.['novaPasta'])
    const base64 = typeof req.body?.['base64'] === 'string' ? (req.body?.['base64'] as string) : ''
    const contentType = str(req.body?.['contentType']) || 'application/octet-stream'

    try {
      let target = sanitizePath(current)

      if (base64) {
        if (base64.length > MAX_BASE64_CHARS) {
          return sendError(res, 413, 'Arquivo muito grande para envio direto.')
        }
        const data = Buffer.from(base64, 'base64')
        if (data.length === 0) return sendError(res, 400, 'Arquivo vazio.')
        await uploadBuffer(target, data, contentType)
      }

      if (novoNome || novaPasta) {
        const currentParts = target.split('/')
        const oldName = currentParts[currentParts.length - 1] as string
        const oldDir = currentParts.slice(0, -1).join('/')
        const nextName = novoNome || oldName
        if (extOf(nextName) !== extOf(oldName)) {
          return sendError(res, 400, 'A extensão do novo nome deve ser igual à original.')
        }
        const nextDir = req.body?.['novaPasta'] !== undefined ? novaPasta : oldDir
        const next = nextDir ? joinDir(nextDir, nextName) : sanitizePath(nextName)
        if (next !== target) {
          const renamed = await renameObject(target, next)
          return sendData(res, renamed)
        }
      }

      return sendData(res, { path: target, url: publicUrl(target) })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha ao editar arquivo.'
      const status = /não encontrado/i.test(message) ? 404 : 502
      return sendError(res, status, message)
    }
  }

  /** DELETE /arquivos?path=... — excluir. */
  static async remove(req: Request, res: Response): Promise<Response> {
    if (!isBunnyConfigured()) return sendError(res, 503, 'Armazenamento de arquivos não configurado (Bunny).')
    const path = str(req.query['path']) || str(req.body?.['path'])
    if (!path) return sendError(res, 400, 'Informe ?path= do arquivo.')
    try {
      const result = await deleteObject(path)
      return sendData(res, { message: 'Arquivo excluído.', ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha ao excluir arquivo.'
      const status = /não encontrado/i.test(message) ? 404 : 502
      return sendError(res, status, message)
    }
  }
}
