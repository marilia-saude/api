import type { Request, Response } from 'express'
import tb_autorizacoes from '../../domain/schemas/tb_autorizacoes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { cirurgiasDoEscopo, filtroEscopoMedico } from '../../helpers/escopo.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export default class AutorizacaoController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const cirurgiaId = str(req.query['cirurgiaId'])
    const status = str(req.query['status'])
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    if (escopoIds !== null) {
      if (cirurgiaId && !escopoIds.includes(cirurgiaId)) return sendData(res, [])
      filter['cirurgiaId'] = { $in: escopoIds }
    } else if (cirurgiaId) {
      filter['cirurgiaId'] = cirurgiaId
    }
    if (status) filter['status'] = status
    const autorizacoes = await tb_autorizacoes.find(filter).sort({ createdAt: -1 }).limit(1000).lean()
    const cirurgiaIds = [...new Set(autorizacoes.map((a) => a.cirurgiaId))]
    const cirurgias = await tb_cirurgias
      .find({ userId, id: { $in: cirurgiaIds } })
      .select({ id: 1, pacienteId: 1, medicoId: 1, procedimento: 1, dataPrevista: 1, solicitacao: 1 })
      .lean()
    const pacienteIds = [...new Set(cirurgias.map((c) => c.pacienteId))]
    const medicoIds = [...new Set(cirurgias.map((c) => c.medicoId))]
    const [pacientes, medicos] = await Promise.all([
      tb_pacientes.find({ userId, id: { $in: pacienteIds } }).select({ id: 1, nome: 1, convenio: 1 }).lean(),
      tb_medicos.find({ userId, id: { $in: medicoIds } }).select({ id: 1, nome: 1 }).lean(),
    ])
    const cirurgiaMap = new Map(cirurgias.map((c) => [c.id, c]))
    const pacienteMap = new Map(pacientes.map((p) => [p.id, p]))
    const medicoMap = new Map(medicos.map((m) => [m.id, m]))
    const enriched = autorizacoes.map((a) => {
      const cirurgia = cirurgiaMap.get(a.cirurgiaId)
      const paciente = cirurgia ? pacienteMap.get(cirurgia.pacienteId) : undefined
      const medico = cirurgia ? medicoMap.get(cirurgia.medicoId) : undefined
      return {
        ...a,
        pacienteId: cirurgia?.pacienteId ?? null,
        pacienteNome: paciente?.nome ?? '—',
        pacienteConvenio: paciente?.convenio ?? null,
        medicoId: cirurgia?.medicoId ?? null,
        medicoNome: medico?.nome ?? '—',
        procedimento: cirurgia?.procedimento ?? '—',
        cirurgiaSolicitacao: cirurgia?.solicitacao ?? null,
        dataPrevista: cirurgia?.dataPrevista ?? null,
      }
    })
    return sendData(res, enriched)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.body?.['cirurgiaId'])
    const convenio = str(req.body?.['convenio'])
    if (!cirurgiaId) return sendError(res, 400, 'Informe a cirurgia.')
    if (!convenio) return sendError(res, 400, 'Informe o convênio.')
    // Regra de negócio: a cirurgia precisa pertencer ao mesmo usuário.
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) }).lean()
    if (!cirurgia) return sendError(res, 400, 'Cirurgia não encontrada. Selecione uma cirurgia da lista.')
    const created = await tb_autorizacoes.create({
      userId,
      cirurgiaId,
      guia: str(req.body?.['guia']) || null,
      convenio,
      status: 'pendente',
      validade: parseDate(req.body?.['validade']),
      observacoes: str(req.body?.['observacoes']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }

  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const autorizacaoId = str(req.params['autorizacaoId'])
    const status = str(req.body?.['status'])
    if (!['pendente', 'aprovada', 'negada'].includes(status)) return sendError(res, 400, 'Status inválido.')
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    const filtro: Record<string, unknown> = { id: autorizacaoId, userId }
    if (escopoIds !== null) filtro['cirurgiaId'] = { $in: escopoIds }
    const updated = await tb_autorizacoes
      .findOneAndUpdate(filtro, { $set: { status } }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Autorização não encontrada.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const autorizacaoId = str(req.params['autorizacaoId'])
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    const filtro: Record<string, unknown> = { id: autorizacaoId, userId }
    if (escopoIds !== null) filtro['cirurgiaId'] = { $in: escopoIds }
    const removed = await tb_autorizacoes.findOneAndDelete(filtro).lean()
    if (!removed) return sendError(res, 404, 'Autorização não encontrada.')
    return sendData(res, { message: 'Autorização removida.' })
  }
}
