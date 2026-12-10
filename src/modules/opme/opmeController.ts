import type { Request, Response } from 'express'
import tb_opme from '../../domain/schemas/tb_opme.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import { authUserId, num, sendData, sendError, str } from '../../helpers/http.ts'

export default class OpmeController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const cirurgiaId = str(req.query['cirurgiaId'])
    if (cirurgiaId) filter['cirurgiaId'] = cirurgiaId
    return sendData(res, await tb_opme.find(filter).sort({ createdAt: -1 }).limit(1000).lean())
  }
  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.body?.['cirurgiaId'])
    const item = str(req.body?.['item'])
    if (!cirurgiaId) return sendError(res, 400, 'Informe a cirurgia.')
    if (item.length < 2) return sendError(res, 400, 'Informe o material OPME.')
    // Regra de negócio: a cirurgia precisa pertencer ao mesmo usuário.
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId }).lean()
    if (!cirurgia) return sendError(res, 400, 'Cirurgia não encontrada.')
    const quantidade = num(req.body?.['quantidade'])
    const created = await tb_opme.create({
      userId, cirurgiaId, item,
      fornecedor: str(req.body?.['fornecedor']) || null,
      quantidade: Number.isFinite(quantidade) && quantidade > 0 ? Math.floor(quantidade) : 1,
      status: 'solicitado',
    })
    return sendData(res, created.toObject(), 201)
  }
  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const opmeId = str(req.params['opmeId'])
    const status = str(req.body?.['status'])
    if (!['solicitado', 'aprovado', 'entregue'].includes(status)) return sendError(res, 400, 'Status inválido.')
    const updated = await tb_opme.findOneAndUpdate({ id: opmeId, userId }, { $set: { status } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Item OPME não encontrado.')
    return sendData(res, updated)
  }
  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const removed = await tb_opme.findOneAndDelete({ id: str(req.params['opmeId']), userId }).lean()
    if (!removed) return sendError(res, 404, 'Item OPME não encontrado.')
    return sendData(res, { message: 'Item removido.' })
  }
}
