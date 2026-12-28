import type { Request, Response } from 'express'
import tb_lancamentos from '../../domain/schemas/tb_lancamentos.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { authUserId, num, sendData, sendError, str } from '../../helpers/http.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

async function enrich(userId: string, rows: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const pacienteIds = [...new Set(rows.map((r) => str(r['pacienteId'])).filter(Boolean))]
  const medicoIds = [...new Set(rows.map((r) => str(r['medicoId'])).filter(Boolean))]
  const cirurgiaIds = [...new Set(rows.map((r) => str(r['cirurgiaId'])).filter(Boolean))]
  const [pacientes, medicos, cirurgias] = await Promise.all([
    tb_pacientes.find({ userId, id: { $in: pacienteIds } }).select({ id: 1, nome: 1 }).lean(),
    tb_medicos.find({ userId, id: { $in: medicoIds } }).select({ id: 1, nome: 1 }).lean(),
    tb_cirurgias.find({ userId, id: { $in: cirurgiaIds } }).select({ id: 1, procedimento: 1 }).lean(),
  ])
  const pacienteMap = new Map(pacientes.map((p) => [p.id, p.nome]))
  const medicoMap = new Map(medicos.map((m) => [m.id, m.nome]))
  const cirurgiaMap = new Map(cirurgias.map((c) => [c.id, c.procedimento]))
  return rows.map((r) => ({
    ...r,
    pacienteId: (r['pacienteId'] as string | null) ?? null,
    medicoId: (r['medicoId'] as string | null) ?? null,
    cirurgiaId: (r['cirurgiaId'] as string | null) ?? null,
    pacienteNome: r['pacienteId'] ? pacienteMap.get(String(r['pacienteId'])) ?? null : null,
    medicoNome: r['medicoId'] ? medicoMap.get(String(r['medicoId'])) ?? null : null,
    procedimento: r['cirurgiaId'] ? cirurgiaMap.get(String(r['cirurgiaId'])) ?? null : null,
  }))
}

export default class FinanceiroController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const tipo = str(req.query['tipo'])
    const status = str(req.query['status'])
    const medicoId = str(req.query['medicoId'])
    const pacienteId = str(req.query['pacienteId'])
    const cirurgiaId = str(req.query['cirurgiaId'])
    if (tipo) filter['tipo'] = tipo
    if (status) filter['status'] = status
    if (medicoId) filter['medicoId'] = medicoId
    if (pacienteId) filter['pacienteId'] = pacienteId
    if (cirurgiaId) filter['cirurgiaId'] = cirurgiaId
    const rows = await tb_lancamentos.find(filter).sort({ data: -1, createdAt: -1 }).limit(2000).lean()
    return sendData(res, await enrich(userId, rows as unknown as Array<Record<string, unknown>>))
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

  private static async validarVinculos(
    userId: string,
    ids: { pacienteId: string | null; medicoId: string | null; cirurgiaId: string | null },
    autoPreencher: boolean,
  ): Promise<{ error?: string; pacienteId?: string | null; medicoId?: string | null; cirurgiaId?: string | null }> {
    let { pacienteId, medicoId, cirurgiaId } = ids
    if (cirurgiaId) {
      const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId }).lean()
      if (!cirurgia) return { error: 'Cirurgia não encontrada.' }
      if (autoPreencher) {
        if (!pacienteId) pacienteId = cirurgia.pacienteId
        if (!medicoId) medicoId = cirurgia.medicoId
      }
    }
    if (pacienteId) {
      const paciente = await tb_pacientes.exists({ id: pacienteId, userId })
      if (!paciente) return { error: 'Paciente não encontrado.' }
    }
    if (medicoId) {
      const medico = await tb_medicos.exists({ id: medicoId, userId })
      if (!medico) return { error: 'Médico não encontrado.' }
    }
    return { pacienteId, medicoId, cirurgiaId }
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
    const vinculos = await FinanceiroController.validarVinculos(
      userId,
      {
        pacienteId: str(req.body?.['pacienteId']) || null,
        medicoId: str(req.body?.['medicoId']) || null,
        cirurgiaId: str(req.body?.['cirurgiaId']) || null,
      },
      true,
    )
    if (vinculos.error) return sendError(res, 400, vinculos.error)
    const created = await tb_lancamentos.create({
      userId,
      tipo: tipo as 'receita' | 'despesa',
      valor,
      descricao,
      categoria: str(req.body?.['categoria']) || null,
      data,
      status: str(req.body?.['status']) === 'pago' ? 'pago' : 'pendente',
      cirurgiaId: vinculos.cirurgiaId ?? null,
      pacienteId: vinculos.pacienteId ?? null,
      medicoId: vinculos.medicoId ?? null,
    })
    const [enriched] = await enrich(userId, [created.toObject() as unknown as Record<string, unknown>])
    return sendData(res, enriched, 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const lancamentoId = str(req.params['lancamentoId'])
    const existente = await tb_lancamentos.findOne({ id: lancamentoId, userId }).lean()
    if (!existente) return sendError(res, 404, 'Lançamento não encontrado.')
    const patch: Record<string, unknown> = {}
    if (req.body?.['tipo'] !== undefined) {
      const tipo = str(req.body['tipo'])
      if (!['receita', 'despesa'].includes(tipo)) return sendError(res, 400, 'Tipo deve ser receita ou despesa.')
      patch['tipo'] = tipo
    }
    if (req.body?.['valor'] !== undefined) {
      const valor = num(req.body['valor'])
      if (!Number.isFinite(valor) || valor <= 0) return sendError(res, 400, 'Valor deve ser maior que zero.')
      patch['valor'] = valor
    }
    if (req.body?.['descricao'] !== undefined) {
      const descricao = str(req.body['descricao'])
      if (descricao.length < 2) return sendError(res, 400, 'Informe a descrição.')
      patch['descricao'] = descricao
    }
    if (req.body?.['categoria'] !== undefined) patch['categoria'] = str(req.body['categoria']) || null
    if (req.body?.['data'] !== undefined) {
      const data = parseDate(req.body['data'])
      if (!data) return sendError(res, 400, 'Data inválida.')
      patch['data'] = data
    }
    if (req.body?.['status'] !== undefined) {
      const status = str(req.body['status'])
      if (!['pago', 'pendente'].includes(status)) return sendError(res, 400, 'Status inválido.')
      patch['status'] = status
    }
    const tocouVinculos =
      req.body?.['pacienteId'] !== undefined ||
      req.body?.['medicoId'] !== undefined ||
      req.body?.['cirurgiaId'] !== undefined
    if (tocouVinculos) {
      const cirurgiaId =
        req.body?.['cirurgiaId'] !== undefined ? str(req.body['cirurgiaId']) || null : existente.cirurgiaId
      const pacienteInformado =
        req.body?.['pacienteId'] !== undefined ? str(req.body['pacienteId']) || null : undefined
      const medicoInformado =
        req.body?.['medicoId'] !== undefined ? str(req.body['medicoId']) || null : undefined
      const pacienteId = pacienteInformado !== undefined ? pacienteInformado : existente.pacienteId
      const medicoId = medicoInformado !== undefined ? medicoInformado : existente.medicoId
      const autoPreencher = req.body?.['cirurgiaId'] !== undefined && Boolean(cirurgiaId)
      const vinculos = await FinanceiroController.validarVinculos(userId, { pacienteId, medicoId, cirurgiaId }, autoPreencher)
      if (vinculos.error) return sendError(res, 400, vinculos.error)
      patch['pacienteId'] = vinculos.pacienteId ?? null
      patch['medicoId'] = vinculos.medicoId ?? null
      patch['cirurgiaId'] = vinculos.cirurgiaId ?? null
    }
    const updated = await tb_lancamentos
      .findOneAndUpdate({ id: lancamentoId, userId }, { $set: patch }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Lançamento não encontrado.')
    const [enriched] = await enrich(userId, [updated as unknown as Record<string, unknown>])
    return sendData(res, enriched)
  }

  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const status = str(req.body?.['status'])
    if (!['pago', 'pendente'].includes(status)) return sendError(res, 400, 'Status inválido.')
    const updated = await tb_lancamentos
      .findOneAndUpdate({ id: str(req.params['lancamentoId']), userId }, { $set: { status } }, { new: true })
      .lean()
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
