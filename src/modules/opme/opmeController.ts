import type { Request, Response } from 'express'
import tb_opme from '../../domain/schemas/tb_opme.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import { authUserId, num, sendData, sendError, str } from '../../helpers/http.ts'
import { cirurgiasDoEscopo, filtroEscopoMedico } from '../../helpers/escopo.ts'

export default class OpmeController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const cirurgiaId = str(req.query['cirurgiaId'])
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    if (escopoIds !== null) {
      if (cirurgiaId && !escopoIds.includes(cirurgiaId)) return sendData(res, [])
      filter['cirurgiaId'] = { $in: escopoIds }
    } else if (cirurgiaId) {
      filter['cirurgiaId'] = cirurgiaId
    }
    const rows = await tb_opme.find(filter).sort({ createdAt: -1 }).limit(1000).lean()
    const cirurgiaIds = [...new Set(rows.map((r) => r.cirurgiaId))]
    const cirurgias = await tb_cirurgias
      .find({ userId, id: { $in: cirurgiaIds } })
      .select({ id: 1, pacienteId: 1, procedimento: 1 })
      .lean()
    const pacienteIds = [...new Set(cirurgias.map((c) => c.pacienteId))]
    const pacientes = await tb_pacientes.find({ userId, id: { $in: pacienteIds } }).select({ id: 1, nome: 1 }).lean()
    const cirurgiaMap = new Map(cirurgias.map((c) => [c.id, c]))
    const pacienteMap = new Map(pacientes.map((p) => [p.id, p.nome]))
    const enriched = rows.map((r) => {
      const cirurgia = cirurgiaMap.get(r.cirurgiaId)
      return {
        ...r,
        pacienteId: cirurgia?.pacienteId ?? null,
        pacienteNome: cirurgia ? pacienteMap.get(cirurgia.pacienteId) ?? null : null,
        procedimento: cirurgia?.procedimento ?? null,
      }
    })
    return sendData(res, enriched)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.body?.['cirurgiaId'])
    const item = str(req.body?.['item'])
    if (!cirurgiaId) return sendError(res, 400, 'Informe a cirurgia.')
    if (item.length < 2) return sendError(res, 400, 'Informe o material OPME.')
    // Regra de negócio: a cirurgia precisa pertencer ao mesmo usuário.
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) }).lean()
    if (!cirurgia) return sendError(res, 400, 'Cirurgia não encontrada.')
    const quantidade = num(req.body?.['quantidade'])
    const created = await tb_opme.create({
      userId,
      cirurgiaId,
      item,
      descricao: str(req.body?.['descricao']) || null,
      fornecedor: str(req.body?.['fornecedor']) || null,
      quantidade: Number.isFinite(quantidade) && quantidade > 0 ? Math.floor(quantidade) : 1,
      status: 'solicitado',
    })
    // Ter item de OPME vinculado implica "Possui OPME = Sim".
    if (!cirurgia.temOpme) {
      await tb_cirurgias.updateOne({ id: cirurgiaId, userId }, { $set: { temOpme: true } })
    }
    return sendData(res, created.toObject(), 201)
  }

  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const opmeId = str(req.params['opmeId'])
    const status = str(req.body?.['status'])
    if (!['solicitado', 'aprovado', 'entregue'].includes(status)) return sendError(res, 400, 'Status inválido.')
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    const filtro: Record<string, unknown> = { id: opmeId, userId }
    if (escopoIds !== null) filtro['cirurgiaId'] = { $in: escopoIds }
    const updated = await tb_opme.findOneAndUpdate(filtro, { $set: { status } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Item OPME não encontrado.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    const filtro: Record<string, unknown> = { id: str(req.params['opmeId']), userId }
    if (escopoIds !== null) filtro['cirurgiaId'] = { $in: escopoIds }
    const removed = await tb_opme.findOneAndDelete(filtro).lean()
    if (!removed) return sendError(res, 404, 'Item OPME não encontrado.')
    return sendData(res, { message: 'Item removido.' })
  }
}
