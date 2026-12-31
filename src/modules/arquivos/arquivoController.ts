import crypto from 'node:crypto'
import type { Request, Response } from 'express'
import tb_arquivos from '../../domain/schemas/tb_arquivos.ts'
import tb_arquivos_conteudo from '../../domain/schemas/tb_arquivos_conteudo.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import { env } from '../../config/env.ts'
import { authMedicoId, authUserId, optStr, sendData, sendError, str } from '../../helpers/http.ts'
import { cirurgiasDoEscopo, filtroEscopoMedico, pacientesDoMedico } from '../../helpers/escopo.ts'
import {
  buildBunnyCdnUrl,
  buildBunnyStorageUrl,
  deleteObject,
  downloadBuffer,
  isBunnyConfigured,
  moveObject,
  sanitizePath,
  uploadBuffer,
} from '../../providers/bunny.ts'

/** ~8 MB de arquivo (base64 tem ~33% de overhead). server.ts aceita JSON até 12 MB. */
const MAX_BASE64_CHARS = 11_000_000

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

const ALLOWED_EXT = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif',
  'csv', 'xlsx', 'xls', 'doc', 'docx', 'odt', 'ods', 'odp', 'ppt', 'pptx', 'txt',
  'mp4', 'webm', 'mp3', 'zip',
])

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  zip: 'application/zip',
}

type Body = Record<string, unknown>

function bodyOf(req: Request): Body {
  return (req.body && typeof req.body === 'object' ? req.body : {}) as Body
}

function has(body: Body, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key)
}

function currentEnvironment(): string {
  return normalizeEnvironment(env.ENVIRONMENT)
}

function normalizeEnvironment(raw: string): string {
  const value = String(raw || 'DEVELOP')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
  return value || 'DEVELOP'
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function cleanOriginalName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  return base.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255)
}

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  if (index <= 0 || index === name.length - 1) return ''
  return name.slice(index + 1).toLowerCase()
}

function cleanContentType(value: unknown, ext: string): string | null {
  const raw = str(value).toLowerCase()
  if (raw) {
    if (raw.length > 120 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;.*)?$/i.test(raw)) {
      return null
    }
    return raw
  }
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

function decodeBase64(raw: string): Buffer {
  let payload = raw.trim()
  if (payload.startsWith('data:')) {
    const comma = payload.indexOf(',')
    if (comma >= 0) payload = payload.slice(comma + 1)
  }
  payload = payload.replace(/\s+/g, '')
  if (!payload) throw new Error('Conteúdo vazio.')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) throw new Error('base64 inválido.')
  return Buffer.from(payload, 'base64')
}

function parseDateInput(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const raw = value.trim()
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseDateBound(
  value: string,
  end: boolean,
): { date: Date; inclusive: boolean } | null {
  const raw = value.trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const date = new Date(`${raw}T00:00:00.000Z`)
    if (Number.isNaN(date.getTime())) return null
    if (end) {
      date.setUTCDate(date.getUTCDate() + 1)
      return { date, inclusive: false }
    }
    return { date, inclusive: true }
  }
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  return { date, inclusive: true }
}

function randomAlnum16(): string {
  let out = ''
  while (out.length < 16) {
    // 256 / 62 = 4 e resto 8: descarta bytes >= 248 para não enviesar.
    for (const byte of crypto.randomBytes(24)) {
      if (byte >= 248) continue
      out += ALNUM[byte % ALNUM.length]
      if (out.length === 16) break
    }
  }
  return out
}

async function generateFileId(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const id = randomAlnum16()
    if (!(await tb_arquivos.exists({ id }))) return id
  }
  throw new Error('Não foi possível gerar um identificador único para o arquivo.')
}

function bufferFromDb(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value
  if (value && typeof value === 'object') {
    const bin = value as { buffer?: ArrayBuffer; value?: () => unknown }
    if (bin.buffer instanceof ArrayBuffer) return Buffer.from(bin.buffer)
    if (typeof bin.value === 'function') {
      const v = bin.value()
      if (Buffer.isBuffer(v)) return v
      if (typeof v === 'string') return Buffer.from(v, 'binary')
    }
  }
  return Buffer.from(value as ArrayBuffer)
}

function buildStoragePath(
  ambiente: string,
  medicoId: string,
  pacienteId: string,
  fileId: string,
  ext: string,
): string {
  // Solicitações sem médico são válidas (médico opcional no formulário).
  return sanitizePath(`${ambiente}/${medicoId || 'sem-medico'}/${pacienteId}/${fileId}.${ext}`)
}

async function validateDoctorPatient(
  userId: string,
  medicoId: string,
  pacienteId: string,
  escopoMedicoId: string | null = null,
): Promise<string | null> {
  // Médico é opcional na solicitação; quando informado precisa existir no tenant.
  if (!pacienteId) return 'Informe o paciente.'
  const paciente = await tb_pacientes.exists({ id: pacienteId, userId })
  if (!paciente) return 'Paciente não encontrado.'
  if (medicoId) {
    const medico = await tb_medicos.exists({ id: medicoId, userId })
    if (!medico) return 'Médico não encontrado.'
  }
  if (escopoMedicoId !== null) {
    if (medicoId && medicoId !== escopoMedicoId) return 'Arquivo não pertence aos seus processos.'
    const pacienteOk =
      (await tb_pacientes.exists({ id: pacienteId, userId, medicoId: escopoMedicoId })) ||
      (await tb_cirurgias.exists({ userId, medicoId: escopoMedicoId, pacienteId }))
    if (!pacienteOk) return 'Paciente não encontrado.'
  }
  return null
}

/**
 * Filtro de escopo do médico aplicável a arquivos: enxerga somente anexos
 * vinculados às próprias cirurgias (ou, sem cirurgia, de pacientes do escopo).
 * O critério é cirurgia/paciente — não confia no campo medicoId do arquivo.
 */
async function escopoArquivo(req: Request): Promise<Record<string, unknown>> {
  const medicoId = authMedicoId(req)
  if (medicoId === null) return {}
  const [cirurgiaIds, pacienteIds] = await Promise.all([
    cirurgiasDoEscopo(req, tb_cirurgias),
    pacientesDoMedico(req, tb_cirurgias),
  ])
  return {
    $or: [
      { cirurgiaId: { $in: cirurgiaIds ?? [] } },
      {
        $and: [
          { $or: [{ cirurgiaId: null }, { cirurgiaId: { $exists: false } }, { cirurgiaId: '' }] },
          { pacienteId: { $in: pacienteIds ?? [] } },
        ],
      },
    ],
  }
}

function readOptionalText(
  value: unknown,
  max: number,
  label: string,
): { ok: true; value: string | null } | { ok: false; message: string } {
  const parsed = optStr(value)
  if (parsed && parsed.length > max) {
    return { ok: false, message: `${label} muito longo (máx. ${max} caracteres).` }
  }
  return { ok: true, value: parsed }
}

function readTipo(value: unknown): string | null {
  const tipo = str(value)
  if (tipo.length < 2 || tipo.length > 60) return null
  return tipo
}

function statusFromBunnyError(message: string): number {
  return /não encontrado/i.test(message) ? 404 : 502
}

export default class ArquivoController {
  /** GET /arquivos — busca por médico, paciente, datas, hospital, tipo, prontuário etc. */
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const conditions: Array<Record<string, unknown>> = [{ userId }]
    const escopoMedicoId = authMedicoId(req)

    const ambienteRaw = str(req.query['ambiente'])
    if (ambienteRaw !== '*') {
      conditions.push({ ambiente: ambienteRaw ? normalizeEnvironment(ambienteRaw) : currentEnvironment() })
    }

    const medicoId = str(req.query['medicoId'])
    if (medicoId) conditions.push({ medicoId })
    const pacienteId = str(req.query['pacienteId'])
    if (pacienteId) conditions.push({ pacienteId })
    const prontuarioId = str(req.query['prontuarioId'])
    if (prontuarioId) conditions.push({ prontuarioId })
    const cirurgiaId = str(req.query['cirurgiaId'])
    if (cirurgiaId) conditions.push({ cirurgiaId })
    const tipo = str(req.query['tipo'])
    if (tipo) conditions.push({ tipo: new RegExp(`^${escapeRegex(tipo)}$`, 'i') })
    const hospital = str(req.query['hospital'])
    if (hospital) conditions.push({ hospital: new RegExp(escapeRegex(hospital), 'i') })

    // Busca textual por nome do médico/paciente (além do id exato acima).
    const medicoTerm = str(req.query['medico']) || str(req.query['medicoNome'])
    if (medicoTerm) {
      const ids = await tb_medicos
        .find({
          userId,
          $or: [{ nome: new RegExp(escapeRegex(medicoTerm), 'i') }, { id: medicoTerm }],
        })
        .distinct('id')
      if (ids.length === 0) {
        res.setHeader('X-Total-Count', '0')
        return sendData(res, [])
      }
      conditions.push({ medicoId: { $in: ids } })
    }

    const pacienteTerm = str(req.query['paciente']) || str(req.query['pacienteNome'])
    if (pacienteTerm) {
      const ids = await tb_pacientes
        .find({
          userId,
          $or: [{ nome: new RegExp(escapeRegex(pacienteTerm), 'i') }, { id: pacienteTerm }],
        })
        .distinct('id')
      if (ids.length === 0) {
        res.setHeader('X-Total-Count', '0')
        return sendData(res, [])
      }
      conditions.push({ pacienteId: { $in: ids } })
    }

    const search = str(req.query['search']) || str(req.query['q'])
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i')
      conditions.push({
        $or: [{ nomeOriginal: regex }, { observacoes: regex }, { hospital: regex }, { tipo: regex }],
      })
    }

    const inicioRaw =
      str(req.query['dataInicio']) || str(req.query['dataDe']) || str(req.query['de'])
    const fimRaw =
      str(req.query['dataFim']) || str(req.query['dataAte']) || str(req.query['ate'])
    const dataRange: Record<string, Date> = {}
    if (inicioRaw) {
      const bound = parseDateBound(inicioRaw, false)
      if (!bound) return sendError(res, 400, 'Data inicial inválida.')
      dataRange['$gte'] = bound.date
    }
    if (fimRaw) {
      const bound = parseDateBound(fimRaw, true)
      if (!bound) return sendError(res, 400, 'Data final inválida.')
      if (bound.inclusive) dataRange['$lte'] = bound.date
      else dataRange['$lt'] = bound.date
    }
    if (Object.keys(dataRange).length > 0) conditions.push({ data: dataRange })

    if (escopoMedicoId !== null) conditions.push(await escopoArquivo(req))
    const filter = conditions.length === 1 ? conditions[0] : { $and: conditions }
    const limitRaw = Number(str(req.query['limit']))
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 5000) : 100
    const pageRaw = Number(str(req.query['page']))
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1

    const [total, items] = await Promise.all([
      tb_arquivos.countDocuments(filter),
      tb_arquivos
        .find(filter)
        .sort({ data: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ])
    res.setHeader('X-Total-Count', String(total))
    return sendData(res, items)
  }

  /** GET /arquivos/:id — metadados completos + URLs (CDN e direta). */
  static async get(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const id = str(req.params['id'])
    const arquivo = await tb_arquivos.findOne({ id, userId, ...(await escopoArquivo(req)) }).lean()
    if (!arquivo) return sendError(res, 404, 'Arquivo não encontrado.')
    return sendData(res, arquivo)
  }

  /**
   * POST /arquivos — hospeda o arquivo e registra na tabela de controle.
   * body: {
   *   base64, nomeOriginal?, contentType?, tipo,
   *   medicoId, pacienteId, prontuarioId?, hospital?, data?, observacoes?
   * }
   */
  static async upload(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const body = bodyOf(req)
    const base64Raw = typeof body['base64'] === 'string' ? body['base64'] : ''
    if (!base64Raw.trim()) return sendError(res, 400, 'Envie o conteúdo em base64.')
    if (base64Raw.length > MAX_BASE64_CHARS) {
      return sendError(res, 413, 'Arquivo muito grande. Limite de ~8 MB por arquivo.')
    }

    let data: Buffer
    try {
      data = decodeBase64(base64Raw)
    } catch {
      return sendError(res, 400, 'base64 inválido.')
    }
    if (data.length === 0) return sendError(res, 400, 'Arquivo vazio.')

    const nomeOriginal = cleanOriginalName(
      str(body['nomeOriginal']) || str(body['nome']) || (str(body['extensao']) ? `arquivo.${str(body['extensao'])}` : ''),
    )
    if (!nomeOriginal) return sendError(res, 400, 'Informe o nome original do arquivo.')
    const extensao = extensionOf(nomeOriginal)
    if (!ALLOWED_EXT.has(extensao)) {
      return sendError(res, 400, `Extensão não permitida. Use: ${[...ALLOWED_EXT].join(', ')}.`)
    }

    const tipo = readTipo(body['tipo'])
    if (!tipo) return sendError(res, 400, 'Informe o tipo do arquivo (ex.: exame, laudo, guia).')

    const contentType = cleanContentType(body['contentType'], extensao)
    if (!contentType) return sendError(res, 400, 'Content-Type inválido.')

    const escopoMedicoId = authMedicoId(req)
    const medicoId = escopoMedicoId ?? str(body['medicoId'])
    const pacienteId = str(body['pacienteId'])
    const refError = await validateDoctorPatient(userId, medicoId, pacienteId, escopoMedicoId)
    if (refError) return sendError(res, 400, refError)

    const prontuario = readOptionalText(body['prontuarioId'], 120, 'ID do prontuário')
    if (!prontuario.ok) return sendError(res, 400, prontuario.message)
    const cirurgiaRaw = readOptionalText(body['cirurgiaId'], 120, 'Cirurgia')
    if (!cirurgiaRaw.ok) return sendError(res, 400, cirurgiaRaw.message)
    if (cirurgiaRaw.value) {
      const cirurgiaOk = await tb_cirurgias.exists({ id: cirurgiaRaw.value, userId, ...filtroEscopoMedico(req) })
      if (!cirurgiaOk) return sendError(res, 400, 'Cirurgia não encontrada.')
    }
    const hospital = readOptionalText(body['hospital'], 160, 'Hospital')
    if (!hospital.ok) return sendError(res, 400, hospital.message)
    const observacoes = readOptionalText(body['observacoes'], 2000, 'Observações')
    if (!observacoes.ok) return sendError(res, 400, observacoes.message)

    const dataRaw = body['data'] ?? body['dataDocumento']
    let dataDocumento: Date
    if (dataRaw === undefined || dataRaw === null || dataRaw === '') {
      dataDocumento = new Date()
    } else {
      const parsed = parseDateInput(dataRaw)
      if (!parsed) return sendError(res, 400, 'Data do documento inválida.')
      dataDocumento = parsed
    }

    const ambiente = currentEnvironment()
    const id = await generateFileId()
    const bunnyPath = buildStoragePath(ambiente, medicoId, pacienteId, id, extensao)

    // Tenta a Bunny Storage; se não estiver configurada ou recusar a credencial,
    // guarda o conteúdo no banco para o anexo funcionar mesmo sem o storage externo.
    let uploaded: { cdnUrl: string; directUrl: string } | null = null
    if (isBunnyConfigured()) {
      try {
        uploaded = await uploadBuffer(bunnyPath, data, contentType)
      } catch (error) {
        console.warn(
          '[arquivos] Bunny indisponível; salvando conteúdo no banco:',
          error instanceof Error ? error.message : error,
        )
      }
    }
    const storage: 'bunny' | 'local' = uploaded ? 'bunny' : 'local'
    const path = storage === 'bunny' ? bunnyPath : `local/${ambiente}/${id}.${extensao}`

    try {
      const created = await tb_arquivos.create({
        id,
        userId,
        ambiente,
        medicoId,
        pacienteId,
        prontuarioId: prontuario.value,
        cirurgiaId: cirurgiaRaw.value,
        tipo,
        nomeOriginal,
        extensao,
        contentType,
        tamanho: data.length,
        hospital: hospital.value,
        data: dataDocumento,
        observacoes: observacoes.value,
        storage,
        path,
        cdnUrl: uploaded?.cdnUrl ?? '',
        directUrl: uploaded?.directUrl ?? '',
      })
      if (storage === 'local') {
        await tb_arquivos_conteudo.create({ arquivoId: id, userId, data, contentType })
      }
      return sendData(res, created.toObject(), 201)
    } catch (error) {
      if (storage === 'bunny') await deleteObject(path).catch(() => undefined)
      else await tb_arquivos_conteudo.deleteOne({ arquivoId: id }).catch(() => undefined)
      throw error
    }
  }

  /** GET /arquivos/:id/download — baixa pelo servidor (Content-Disposition). */
  static async download(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const id = str(req.params['id'])
    const arquivo = await tb_arquivos.findOne({ id, userId, ...(await escopoArquivo(req)) }).lean()
    if (!arquivo) return sendError(res, 404, 'Arquivo não encontrado.')

    try {
      let data: Buffer
      let contentType = arquivo.contentType
      if (arquivo.storage === 'local') {
        const conteudo = await tb_arquivos_conteudo.findOne({ arquivoId: id, userId }).lean()
        if (!conteudo) return sendError(res, 404, 'Arquivo não encontrado.')
        data = bufferFromDb(conteudo.data)
        contentType = conteudo.contentType || contentType
      } else {
        if (!isBunnyConfigured()) return sendError(res, 503, 'Armazenamento de arquivos não configurado (Bunny).')
        const baixado = await downloadBuffer(arquivo.path)
        data = baixado.data
        contentType = arquivo.contentType || baixado.contentType
      }
      const inline = str(req.query['inline']) === '1'
      const asciiName = arquivo.nomeOriginal.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
      res.setHeader('Content-Type', contentType)
      res.setHeader('Content-Length', String(data.length))
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(arquivo.nomeOriginal)}`,
      )
      res.setHeader('Cache-Control', 'private, no-store')
      return res.status(200).send(data)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha ao baixar o arquivo.'
      return sendError(res, statusFromBunnyError(message), message)
    }
  }

  /**
   * PUT/PATCH /arquivos/:id — edita metadados e, opcionalmente, conteúdo.
   * Campos: tipo, hospital, data, observacoes, prontuarioId, nomeOriginal,
   *         medicoId, pacienteId, base64, contentType.
   */
  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const id = str(req.params['id'])
    const arquivo = await tb_arquivos.findOne({ id, userId, ...(await escopoArquivo(req)) }).lean()
    if (!arquivo) return sendError(res, 404, 'Arquivo não encontrado.')

    const body = bodyOf(req)
    const patch: Record<string, unknown> = {}

    if (has(body, 'tipo')) {
      const tipo = readTipo(body['tipo'])
      if (!tipo) return sendError(res, 400, 'Informe o tipo do arquivo (2 a 60 caracteres).')
      patch['tipo'] = tipo
    }
    if (has(body, 'hospital')) {
      const parsed = readOptionalText(body['hospital'], 160, 'Hospital')
      if (!parsed.ok) return sendError(res, 400, parsed.message)
      patch['hospital'] = parsed.value
    }
    if (has(body, 'observacoes')) {
      const parsed = readOptionalText(body['observacoes'], 2000, 'Observações')
      if (!parsed.ok) return sendError(res, 400, parsed.message)
      patch['observacoes'] = parsed.value
    }
    if (has(body, 'prontuarioId')) {
      const parsed = readOptionalText(body['prontuarioId'], 120, 'ID do prontuário')
      if (!parsed.ok) return sendError(res, 400, parsed.message)
      patch['prontuarioId'] = parsed.value
    }
    if (has(body, 'cirurgiaId')) {
      const parsed = readOptionalText(body['cirurgiaId'], 120, 'Cirurgia')
      if (!parsed.ok) return sendError(res, 400, parsed.message)
      if (parsed.value) {
        const cirurgiaOk = await tb_cirurgias.exists({ id: parsed.value, userId, ...filtroEscopoMedico(req) })
        if (!cirurgiaOk) return sendError(res, 400, 'Cirurgia não encontrada.')
      }
      patch['cirurgiaId'] = parsed.value
    }
    if (has(body, 'data') || has(body, 'dataDocumento')) {
      const parsed = parseDateInput(body['data'] ?? body['dataDocumento'])
      if (!parsed) return sendError(res, 400, 'Data do documento inválida.')
      patch['data'] = parsed
    }

    let extensao = arquivo.extensao
    if (has(body, 'nomeOriginal') || has(body, 'nome')) {
      const clean = cleanOriginalName(str(body['nomeOriginal']) || str(body['nome']))
      if (!clean) return sendError(res, 400, 'Informe o nome original do arquivo.')
      const nextExt = extensionOf(clean)
      if (!ALLOWED_EXT.has(nextExt)) {
        return sendError(res, 400, `Extensão não permitida. Use: ${[...ALLOWED_EXT].join(', ')}.`)
      }
      extensao = nextExt
      patch['nomeOriginal'] = clean
      patch['extensao'] = nextExt
    }

    const escopoMedicoId = authMedicoId(req)
    const nextMedicoId = escopoMedicoId ?? (has(body, 'medicoId') ? str(body['medicoId']) : arquivo.medicoId)
    const nextPacienteId = has(body, 'pacienteId') ? str(body['pacienteId']) : arquivo.pacienteId
    if (has(body, 'medicoId') || has(body, 'pacienteId')) {
      const refError = await validateDoctorPatient(userId, nextMedicoId, nextPacienteId, escopoMedicoId)
      if (refError) return sendError(res, 400, refError)
      patch['medicoId'] = nextMedicoId
      patch['pacienteId'] = nextPacienteId
    }

    const extChanged = extensao !== arquivo.extensao
    const hasBase64 = has(body, 'base64')
    let newData: Buffer | null = null
    let contentTypeFinal = arquivo.contentType

    if (hasBase64) {
      const raw = typeof body['base64'] === 'string' ? body['base64'] : ''
      if (!raw.trim()) return sendError(res, 400, 'Envie o conteúdo em base64.')
      if (raw.length > MAX_BASE64_CHARS) {
        return sendError(res, 413, 'Arquivo muito grande. Limite de ~8 MB por arquivo.')
      }
      try {
        newData = decodeBase64(raw)
      } catch {
        return sendError(res, 400, 'base64 inválido.')
      }
      if (newData.length === 0) return sendError(res, 400, 'Arquivo vazio.')

      const parsedContentType = cleanContentType(body['contentType'], extensao)
      if (!parsedContentType) return sendError(res, 400, 'Content-Type inválido.')
      contentTypeFinal = parsedContentType
      patch['contentType'] = contentTypeFinal
      patch['tamanho'] = newData.length
    } else if (has(body, 'contentType')) {
      const parsedContentType = cleanContentType(body['contentType'], extensao)
      if (!parsedContentType) return sendError(res, 400, 'Content-Type inválido.')
      contentTypeFinal = parsedContentType
      patch['contentType'] = contentTypeFinal
    } else if (extChanged) {
      const mapped = MIME_BY_EXT[extensao] ?? arquivo.contentType
      contentTypeFinal = mapped
      patch['contentType'] = mapped
    }

    const newPath = buildStoragePath(
      arquivo.ambiente,
      nextMedicoId,
      nextPacienteId,
      arquivo.id,
      extensao,
    )
    const pathChanged = newPath !== arquivo.path

    try {
      if (newData) {
        const eraLocal = arquivo.storage === 'local'
        let uploaded: { cdnUrl: string; directUrl: string } | null = null
        if (!eraLocal && isBunnyConfigured()) {
          try {
            uploaded = await uploadBuffer(newPath, newData, contentTypeFinal)
          } catch (error) {
            console.warn('[arquivos] Bunny indisponível; atualizando conteúdo no banco:', error instanceof Error ? error.message : error)
          }
        }
        const vaiParaLocal = eraLocal || !uploaded
        if (vaiParaLocal) {
          await tb_arquivos_conteudo.findOneAndUpdate(
            { arquivoId: arquivo.id, userId },
            { $set: { data: newData, contentType: contentTypeFinal } },
            { upsert: true, returnDocument: 'after' },
          )
        }
        const updated = await tb_arquivos
          .findOneAndUpdate(
            { id, userId, ...(await escopoArquivo(req)) },
            {
              $set: {
                ...patch,
                storage: vaiParaLocal ? 'local' : 'bunny',
                path: vaiParaLocal ? `local/${arquivo.ambiente}/${arquivo.id}.${extensao}` : newPath,
                cdnUrl: uploaded?.cdnUrl ?? '',
                directUrl: uploaded?.directUrl ?? '',
              },
            },
            { returnDocument: 'after' },
          )
          .lean()
        if (!updated) return sendError(res, 404, 'Arquivo não encontrado.')
        if (!eraLocal && vaiParaLocal) {
          await deleteObject(arquivo.path).catch(() => undefined)
        } else if (!vaiParaLocal && pathChanged) {
          await deleteObject(arquivo.path).catch((error) => {
            console.error('[arquivos] falha ao remover objeto antigo após troca:', error)
          })
        }
        return sendData(res, updated)
      }

      if (arquivo.storage === 'local') {
        const updated = await tb_arquivos
          .findOneAndUpdate(
            { id, userId, ...(await escopoArquivo(req)) },
            { $set: { ...patch, contentType: contentTypeFinal, extensao } },
            { returnDocument: 'after' },
          )
          .lean()
        if (!updated) return sendError(res, 404, 'Arquivo não encontrado.')
        return sendData(res, updated)
      }

      if (pathChanged) {
        let moved
        try {
          moved = await moveObject(arquivo.path, newPath, contentTypeFinal)
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Falha ao mover o arquivo.'
          return sendError(res, statusFromBunnyError(message), message)
        }
        const updated = await tb_arquivos
          .findOneAndUpdate(
            { id, userId, ...(await escopoArquivo(req)) },
            {
              $set: {
                ...patch,
                path: newPath,
                cdnUrl: moved.cdnUrl,
                directUrl: moved.directUrl,
              },
            },
            { returnDocument: 'after' },
          )
          .lean()
        if (!updated) {
          await moveObject(newPath, arquivo.path, contentTypeFinal).catch(() => undefined)
          return sendError(res, 404, 'Arquivo não encontrado.')
        }
        return sendData(res, updated)
      }

      if (Object.keys(patch).length === 0) return sendData(res, arquivo)

      const updated = await tb_arquivos
        .findOneAndUpdate({ id, userId, ...(await escopoArquivo(req)) }, { $set: patch }, { returnDocument: 'after' })
        .lean()
      if (!updated) return sendError(res, 404, 'Arquivo não encontrado.')
      return sendData(res, updated)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha ao atualizar o arquivo.'
      return sendError(res, 502, message)
    }
  }

  /** DELETE /arquivos/:id — apaga na Bunny e remove o registro de controle. */
  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const id = str(req.params['id'])
    const arquivo = await tb_arquivos.findOne({ id, userId, ...(await escopoArquivo(req)) }).lean()
    if (!arquivo) return sendError(res, 404, 'Arquivo não encontrado.')

    if (arquivo.storage === 'local') {
      await tb_arquivos_conteudo.deleteOne({ arquivoId: arquivo.id, userId })
    } else if (isBunnyConfigured()) {
      try {
        await deleteObject(arquivo.path)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Falha ao excluir o arquivo.'
        // Se o objeto já não existe na Bunny, ainda removemos o registro órfão.
        if (!/não encontrado/i.test(message)) return sendError(res, 502, message)
      }
    }

    await tb_arquivos.deleteOne({ id, userId, ...(await escopoArquivo(req)) })
    return sendData(res, {
      message: 'Arquivo excluído.',
      id: arquivo.id,
      path: arquivo.path,
      cdnUrl: arquivo.storage === 'local' ? '' : buildBunnyCdnUrl(arquivo.path),
      directUrl: arquivo.storage === 'local' ? '' : buildBunnyStorageUrl(arquivo.path),
    })
  }
}
