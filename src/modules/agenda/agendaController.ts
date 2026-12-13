import type { Request, Response } from 'express'
import tb_agendamentos from '../../domain/schemas/tb_agendamentos.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_bloqueios from '../../domain/schemas/tb_bloqueios.ts'
import { diaBloqueadoWhere } from './bloqueioController.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export default class AgendaController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const cirurgiaId = str(req.query['cirurgiaId'])
    if (cirurgiaId) filter['cirurgiaId'] = cirurgiaId
    return sendData(res, await tb_agendamentos.find(filter).sort({ data: 1 }).limit(1000).lean())
  }
  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.body?.['cirurgiaId'])
    const data = parseDate(req.body?.['data'])
    if (!cirurgiaId) return sendError(res, 400, 'Informe a cirurgia.')
    if (!data) return sendError(res, 400, 'Data inválida.')
    // Regra de negócio: a cirurgia precisa pertencer ao mesmo usuário.
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId }).lean()
    if (!cirurgia) return sendError(res, 400, 'Cirurgia não encontrada.')
    // Regra de negócio: dia bloqueado na agenda do médico não recebe agendamento.
    const bloqueio = await tb_bloqueios.findOne(diaBloqueadoWhere(userId, data)).lean()
    if (bloqueio) {
      return sendError(res, 409, `Dia bloqueado na agenda${bloqueio.motivo ? `: ${bloqueio.motivo}` : '.'}`)
    }
    const created = await tb_agendamentos.create({
      userId, cirurgiaId, data,
      sala: str(req.body?.['sala']) || null,
      status: 'agendado',
      observacoes: str(req.body?.['observacoes']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }
  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const status = str(req.body?.['status'])
    if (!['agendado', 'realizado', 'cancelado'].includes(status)) return sendError(res, 400, 'Status inválido.')
    const updated = await tb_agendamentos.findOneAndUpdate({ id: str(req.params['agendamentoId']), userId }, { $set: { status } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Agendamento não encontrado.')
    return sendData(res, updated)
  }
  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const removed = await tb_agendamentos.findOneAndDelete({ id: str(req.params['agendamentoId']), userId }).lean()
    if (!removed) return sendError(res, 404, 'Agendamento não encontrado.')
    return sendData(res, { message: 'Agendamento removido.' })
  }
}
