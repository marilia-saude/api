import type { Request, Response } from 'express'
import tb_lancamentos from '../../domain/schemas/tb_lancamentos.ts'
import { authUserId, num, sendData, sendError, str } from '../../helpers/http.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export default class FinanceiroController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const tipo = str(req.query['tipo'])
    const status = str(req.query['status'])
    if (tipo) filter['tipo'] = tipo
    if (status) filter['status'] = status
    return sendData(res, await tb_lancamentos.find(filter).sort({ data: -1 }).limit(1000).lean())
  }
  static async resumo(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const rows = await tb_lancamentos.aggregate([
      { $match: { userId } },
      { $group: { _id: { tipo: '$tipo', status: '$status' }, total: { $sum: '$valor' } } },
    ])
    let receitasPagas = 0
    let despesasPagas = 0
    let pendente = 0
    for (const r of rows as Array<{ _id: { tipo: string; status: string }; total: number }>) {
      if (r._id.tipo === 'receita' && r._id.status === 'pago') receitasPagas += r.total
      if (r._id.tipo === 'despesa' && r._id.status === 'pago') despesasPagas += r.total
      if (r._id.status === 'pendente') pendente += r.total
    }
    return sendData(res, { receitasPagas, despesasPagas, saldo: receitasPagas - despesasPagas, pendente })
  }
  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const tipo = str(req.body?.['tipo'])
    const valor = num(req.body?.['valor'])
    const descricao = str(req.body?.['descricao'])
    const data = parseDate(req.body?.['data'])
    if (!['receita', 'despesa'].includes(tipo)) return sendError(res, 400, 'Tipo deve ser receita ou despesa.')
    if (!Number.isFinite(valor) || valor <= 0) return sendError(res, 400, 'Valor deve ser maior que zero.')
    if (descricao.length < 2) return sendError(res, 400, 'Informe a descrição.')
    if (!data) return sendError(res, 400, 'Data inválida.')
    const created = await tb_lancamentos.create({
      userId, tipo: tipo as 'receita' | 'despesa', valor, descricao,
      categoria: str(req.body?.['categoria']) || null,
      data,
      status: str(req.body?.['status']) === 'pago' ? 'pago' : 'pendente',
      cirurgiaId: str(req.body?.['cirurgiaId']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }
  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const status = str(req.body?.['status'])
    if (!['pago', 'pendente'].includes(status)) return sendError(res, 400, 'Status inválido.')
    const updated = await tb_lancamentos.findOneAndUpdate({ id: str(req.params['lancamentoId']), userId }, { $set: { status } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Lançamento não encontrado.')
    return sendData(res, updated)
  }
  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const removed = await tb_lancamentos.findOneAndDelete({ id: str(req.params['lancamentoId']), userId }).lean()
    if (!removed) return sendError(res, 404, 'Lançamento não encontrado.')
    return sendData(res, { message: 'Lançamento removido.' })
  }
}
