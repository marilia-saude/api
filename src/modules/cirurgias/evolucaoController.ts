import type { Request, Response } from 'express'
import tb_evolucoes from '../../domain/schemas/tb_evolucoes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_users from '../../domain/schemas/tb_users.ts'
import { authSub, authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { filtroEscopoMedico } from '../../helpers/escopo.ts'

/** Registra entrada automática na evolução (autor = nome do usuário logado). */
export async function logEvolucao(
  tenantId: string,
  cirurgiaId: string,
  texto: string,
  autorId?: string | null,
): Promise<void> {
  const user = await tb_users.findOne({ id: autorId || tenantId }).lean()
  const autor = (user?.name ?? 'Sistema').split(' ')[0] ?? 'Sistema'
  await tb_evolucoes.create({ userId: tenantId, cirurgiaId, texto, autor, automatica: true })
}

export default class EvolucaoController {
  /** GET /cirurgias/:cirurgiaId/evolucoes — timeline do caso (mais recentes primeiro). */
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const cirurgia = await tb_cirurgias
      .findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) })
      .lean()
    if (!cirurgia) return sendError(res, 404, 'Cirurgia não encontrada.')
    const items = await tb_evolucoes.find({ userId, cirurgiaId }).sort({ createdAt: -1 }).limit(500).lean()
    return sendData(res, items)
  }

  /** POST /cirurgias/:cirurgiaId/evolucoes {texto} — entrada manual (secretariado ou médico do caso). */
  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    const sub = authSub(req)
    if (!userId || !sub) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const texto = str(req.body?.['texto'])
    if (texto.length < 2) return sendError(res, 400, 'Escreva a evolução.')
    if (texto.length > 2000) return sendError(res, 400, 'Evolução muito longa (máx. 2000 caracteres).')
    const cirurgia = await tb_cirurgias
      .findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) })
      .lean()
    if (!cirurgia) return sendError(res, 404, 'Cirurgia não encontrada.')
    const user = await tb_users.findOne({ id: sub }).lean()
    const autor = user?.name ?? 'Secretariado'
    const created = await tb_evolucoes.create({ userId, cirurgiaId, texto, autor, automatica: false })
    return sendData(res, created.toObject(), 201)
  }
}
