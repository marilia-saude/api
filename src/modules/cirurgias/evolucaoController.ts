import type { Request, Response } from 'express'
import tb_evolucoes from '../../domain/schemas/tb_evolucoes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_users from '../../domain/schemas/tb_users.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

/** Registra entrada automática na evolução (autor = nome do usuário logado). */
export async function logEvolucao(userId: string, cirurgiaId: string, texto: string): Promise<void> {
  const user = await tb_users.findOne({ id: userId }).lean()
  const autor = (user?.name ?? 'Sistema').split(' ')[0] ?? 'Sistema'
  await tb_evolucoes.create({ userId, cirurgiaId, texto, autor, automatica: true })
}

export default class EvolucaoController {
  /** GET /cirurgias/:cirurgiaId/evolucoes — timeline do caso (mais recentes primeiro). */
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId }).lean()
    if (!cirurgia) return sendError(res, 404, 'Cirurgia não encontrada.')
    const items = await tb_evolucoes.find({ userId, cirurgiaId }).sort({ createdAt: -1 }).limit(500).lean()
    return sendData(res, items)
  }

  /** POST /cirurgias/:cirurgiaId/evolucoes {texto} — entrada manual do secretariado. */
  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const texto = str(req.body?.['texto'])
    if (texto.length < 2) return sendError(res, 400, 'Escreva a evolução.')
    if (texto.length > 2000) return sendError(res, 400, 'Evolução muito longa (máx. 2000 caracteres).')
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId }).lean()
    if (!cirurgia) return sendError(res, 404, 'Cirurgia não encontrada.')
    const user = await tb_users.findOne({ id: userId }).lean()
    const autor = user?.name ?? 'Secretariado'
    const created = await tb_evolucoes.create({ userId, cirurgiaId, texto, autor, automatica: false })
    return sendData(res, created.toObject(), 201)
  }
}
