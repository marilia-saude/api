import type { Request, Response } from 'express'
import tb_bloqueios from '../../domain/schemas/tb_bloqueios.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

function startOfDay(value: Date): Date {
  const d = new Date(value)
  d.setUTCHours(0, 0, 0, 0)
  return d
}

function endOfDay(value: Date): Date {
  const d = new Date(value)
  d.setUTCHours(23, 59, 59, 999)
  return d
}

export function diaBloqueadoWhere(userId: string, data: Date): Record<string, unknown> {
  return { userId, data: { $gte: startOfDay(data), $lte: endOfDay(data) } }
}

export default class BloqueioController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const items = await tb_bloqueios.find({ userId }).sort({ data: 1 }).limit(500).lean()
    return sendData(res, items)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const raw = str(req.body?.['data'])
    const data = raw ? new Date(raw.length === 10 ? `${raw}T00:00:00.000Z` : raw) : null
    if (!data || Number.isNaN(data.getTime())) return sendError(res, 400, 'Data inválida.')
    const turno = str(req.body?.['turno'])
    if (!['manha', 'tarde', 'dia'].includes(turno || 'dia')) {
      return sendError(res, 400, 'Turno inválido (manha|tarde|dia).')
    }
    const created = await tb_bloqueios.create({
      userId,
      data,
      turno: (turno || 'dia') as 'manha' | 'tarde' | 'dia',
      motivo: str(req.body?.['motivo']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const removed = await tb_bloqueios.findOneAndDelete({ id: str(req.params['bloqueioId']), userId }).lean()
    if (!removed) return sendError(res, 404, 'Bloqueio não encontrado.')
    return sendData(res, { message: 'Bloqueio removido.' })
  }
}
