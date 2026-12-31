import type { Request, Response } from 'express'
import tb_bloqueios from '../../domain/schemas/tb_bloqueios.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { authMedicoId, authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { isoDay, parseDayStart } from '../../helpers/search.ts'

function startOfDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
}

function endOfDay(value: Date): Date {
  return new Date(startOfDay(value).getTime() + 86_400_000 - 1)
}

function normalizeBloqueio<T extends Record<string, unknown>>(item: T): T & {
  dataInicio: Date
  dataFim: Date
  medicoId: string | null
} {
  const inicio = item['dataInicio'] ? new Date(String(item['dataInicio'])) : new Date(String(item['data']))
  const fim = item['dataFim'] ? new Date(String(item['dataFim'])) : inicio
  return {
    ...item,
    dataInicio: inicio,
    dataFim: fim,
    medicoId: (item['medicoId'] as string | null | undefined) ?? null,
  }
}

/**
 * Localiza bloqueio que cobre a data para o médico informado.
 * Registros antigos sem medicoId são tratados como bloqueio geral.
 */
export async function buscarBloqueioDoMedico(
  userId: string,
  medicoId: string | null,
  data: Date,
): Promise<Record<string, unknown> | null> {
  const diaInicio = startOfDay(data)
  const diaFim = endOfDay(data)
  const filtro: Record<string, unknown> = {
    userId,
    $or: [
      { medicoId: medicoId ?? { $exists: false } },
      { medicoId: null },
      { medicoId: { $exists: false } },
    ],
    $and: [
      {
        $or: [
          {
            dataInicio: { $lte: diaFim },
            dataFim: { $gte: diaInicio },
          },
          {
            $and: [
              { $or: [{ dataInicio: { $exists: false } }, { dataInicio: null }] },
              { data: { $gte: diaInicio, $lte: diaFim } },
            ],
          },
        ],
      },
    ],
  }
  if (!medicoId) {
    filtro['$or'] = [{ medicoId: null }, { medicoId: { $exists: false } }]
  }
  const encontrado = await tb_bloqueios.findOne(filtro).lean()
  return (encontrado as Record<string, unknown> | null) ?? null
}

export function diaBloqueadoWhere(userId: string, data: Date, medicoId?: string | null): Record<string, unknown> {
  const diaInicio = startOfDay(data)
  const diaFim = endOfDay(data)
  const filtro: Record<string, unknown> = {
    userId,
    $and: [
      {
        $or: [
          { dataInicio: { $lte: diaFim }, dataFim: { $gte: diaInicio } },
          {
            $and: [
              { $or: [{ dataInicio: { $exists: false } }, { dataInicio: null }] },
              { data: { $gte: diaInicio, $lte: diaFim } },
            ],
          },
        ],
      },
    ],
  }
  if (medicoId) {
    filtro['$or'] = [{ medicoId }, { medicoId: null }, { medicoId: { $exists: false } }]
  }
  return filtro
}

export default class BloqueioController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const escopoMedicoId = authMedicoId(req)
    const medicoId = escopoMedicoId ?? str(req.query['medicoId'])
    const filtro: Record<string, unknown> = { userId }
    if (escopoMedicoId !== null) {
      filtro['$or'] = [{ medicoId: escopoMedicoId }, { medicoId: null }, { medicoId: { $exists: false } }]
    } else if (medicoId) {
      filtro['medicoId'] = medicoId
    }
    const [items, medicos] = await Promise.all([
      tb_bloqueios.find(filtro).sort({ data: 1, dataInicio: 1 }).limit(500).lean(),
      tb_medicos.find({ userId, ...(escopoMedicoId !== null ? { id: escopoMedicoId } : {}) }).select({ id: 1, nome: 1 }).lean(),
    ])
    const medicoMap = new Map(medicos.map((m) => [m.id, m.nome]))
    const enriched = items.map((raw) => {
      const item = normalizeBloqueio(raw as unknown as Record<string, unknown>)
      const medicoIdItem = item.medicoId
      return {
        ...item,
        medicoNome: medicoIdItem ? medicoMap.get(medicoIdItem) ?? null : null,
        dataInicioLabel: isoDay(item.dataInicio),
        dataFimLabel: isoDay(item.dataFim),
      }
    })
    return sendData(res, enriched)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const medicoId = str(req.body?.['medicoId'])
    if (!medicoId) return sendError(res, 400, 'Informe o médico do bloqueio.')
    const medico = await tb_medicos.findOne({ id: medicoId, userId }).lean()
    if (!medico) return sendError(res, 400, 'Médico não encontrado.')
    const generateFrom = (value: unknown): Date | null => {
      if (typeof value !== 'string') return null
      const raw = value.trim()
      if (!raw) return null
      const parsed = parseDayStart(raw)
      if (!parsed || Number.isNaN(parsed.getTime())) return null
      return parsed
    }
    const dataInicio = generateFrom(req.body?.['dataInicio'] ?? req.body?.['data'])
    const dataFim = generateFrom(req.body?.['dataFim'] ?? req.body?.['dataInicio'] ?? req.body?.['data'])
    if (!dataInicio) return sendError(res, 400, 'Data de início inválida.')
    if (!dataFim) return sendError(res, 400, 'Data de término inválida.')
    if (dataFim.getTime() < dataInicio.getTime()) {
      return sendError(res, 400, 'A data de término deve ser igual ou posterior à data de início.')
    }
    const turno = str(req.body?.['turno'])
    if (!['manha', 'tarde', 'dia'].includes(turno || 'dia')) {
      return sendError(res, 400, 'Turno inválido (manha|tarde|dia).')
    }
    const created = await tb_bloqueios.create({
      userId,
      medicoId,
      data: dataInicio,
      dataInicio,
      dataFim,
      turno: (turno || 'dia') as 'manha' | 'tarde' | 'dia',
      motivo: str(req.body?.['motivo']) || null,
    })
    return sendData(res, { ...created.toObject(), medicoNome: medico.nome }, 201)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const removed = await tb_bloqueios.findOneAndDelete({ id: str(req.params['bloqueioId']), userId }).lean()
    if (!removed) return sendError(res, 404, 'Bloqueio não encontrado.')
    return sendData(res, { message: 'Bloqueio removido.' })
  }
}
