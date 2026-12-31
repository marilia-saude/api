import type { Request, Response } from 'express'
import tb_agendamentos from '../../domain/schemas/tb_agendamentos.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { buscarBloqueioDoMedico } from './bloqueioController.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { cirurgiasDoEscopo, filtroEscopoMedico } from '../../helpers/escopo.ts'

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
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    if (escopoIds !== null) {
      if (cirurgiaId && !escopoIds.includes(cirurgiaId)) return sendData(res, [])
      filter['cirurgiaId'] = cirurgiaId ? cirurgiaId : { $in: escopoIds }
    } else if (cirurgiaId) {
      filter['cirurgiaId'] = cirurgiaId
    }
    const agendamentos = await tb_agendamentos.find(filter).sort({ data: 1 }).limit(1000).lean()
    const cirurgiaIds = [...new Set(agendamentos.map((a) => a.cirurgiaId))]
    const cirurgias = await tb_cirurgias
      .find({ userId, id: { $in: cirurgiaIds } })
      .select({ id: 1, pacienteId: 1, medicoId: 1, procedimento: 1, hospital: 1 })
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
    const enriched = agendamentos.map((a) => {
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
        hospital: cirurgia?.hospital ?? null,
      }
    })
    const medicoId = str(req.query['medicoId'])
    const filtrados = medicoId ? enriched.filter((a) => a.medicoId === medicoId) : enriched
    return sendData(res, filtrados)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.body?.['cirurgiaId'])
    const data = parseDate(req.body?.['data'])
    if (!cirurgiaId) return sendError(res, 400, 'Informe a cirurgia.')
    if (!data) return sendError(res, 400, 'Data inválida.')
    // Regra de negócio: a cirurgia precisa pertencer ao mesmo usuário.
    const cirurgia = await tb_cirurgias.findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) }).lean()
    if (!cirurgia) return sendError(res, 400, 'Cirurgia não encontrada.')
    // Regra de negócio: bloqueio do médico (por médico + período) recusa o agendamento.
    const bloqueio = await buscarBloqueioDoMedico(userId, cirurgia.medicoId, data)
    if (bloqueio) {
      const medico = await tb_medicos.findOne({ id: cirurgia.medicoId, userId }).select({ nome: 1 }).lean()
      const motivo = typeof bloqueio['motivo'] === 'string' && bloqueio['motivo'] ? ` Motivo: ${bloqueio['motivo']}.` : ''
      return sendError(
        res,
        409,
        `Agenda bloqueada para ${medico?.nome ?? 'o médico'} nesta data.${motivo}`,
        { code: 'AGENDA_BLOQUEADA' },
      )
    }
    const created = await tb_agendamentos.create({
      userId,
      cirurgiaId,
      data,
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
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    const filtroAg: Record<string, unknown> = { id: str(req.params['agendamentoId']), userId }
    if (escopoIds !== null) filtroAg['cirurgiaId'] = { $in: escopoIds }
    const updated = await tb_agendamentos
      .findOneAndUpdate(filtroAg, { $set: { status } }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Agendamento não encontrado.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const escopoIds = await cirurgiasDoEscopo(req, tb_cirurgias)
    const filtroAg: Record<string, unknown> = { id: str(req.params['agendamentoId']), userId }
    if (escopoIds !== null) filtroAg['cirurgiaId'] = { $in: escopoIds }
    const removed = await tb_agendamentos.findOneAndDelete(filtroAg).lean()
    if (!removed) return sendError(res, 404, 'Agendamento não encontrado.')
    return sendData(res, { message: 'Agendamento removido.' })
  }
}
