import type { Request, Response } from 'express'
import tb_cirurgias, { type EtapaCirurgia } from '../../domain/schemas/tb_cirurgias.ts'
import tb_autorizacoes from '../../domain/schemas/tb_autorizacoes.ts'
import tb_opme from '../../domain/schemas/tb_opme.ts'
import tb_agendamentos from '../../domain/schemas/tb_agendamentos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { logEvolucao } from './evolucaoController.ts'
import { buscarBloqueioDoMedico } from '../agenda/bloqueioController.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

const ETAPAS: EtapaCirurgia[] = ['solicitacao', 'autorizacao', 'opme', 'agendada', 'realizada', 'faturamento']

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

async function mensagemBloqueio(
  userId: string,
  medicoId: string,
  data: Date,
): Promise<string | null> {
  const bloqueio = await buscarBloqueioDoMedico(userId, medicoId, data)
  if (!bloqueio) return null
  const medico = await tb_medicos.findOne({ id: medicoId, userId }).select({ nome: 1 }).lean()
  const motivo = typeof bloqueio['motivo'] === 'string' && bloqueio['motivo'] ? ` Motivo: ${bloqueio['motivo']}.` : ''
  return `Agenda bloqueada para ${medico?.nome ?? 'o médico'} nesta data. Escolha outra data.${motivo}`
}

export default class CirurgiaController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId }
    const etapa = str(req.query['etapa'])
    const status = str(req.query['status'])
    const medicoId = str(req.query['medicoId'])
    const pacienteId = str(req.query['pacienteId'])
    if (etapa) filter['etapa'] = etapa
    if (status) filter['status'] = status
    if (medicoId) filter['medicoId'] = medicoId
    if (pacienteId) filter['pacienteId'] = pacienteId
    const cirurgias = await tb_cirurgias.find(filter).sort({ dataPrevista: 1, createdAt: -1 }).limit(1000).lean()
    return sendData(res, cirurgias)
  }

  static async pipeline(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const counts = await tb_cirurgias.aggregate([
      { $match: { userId, status: 'ativa' } },
      { $group: { _id: '$etapa', total: { $sum: 1 } } },
    ])
    const byEtapa: Record<string, number> = Object.fromEntries(ETAPAS.map((e) => [e, 0]))
    for (const row of counts as Array<{ _id: string; total: number }>) byEtapa[row._id] = row.total
    return sendData(res, { etapas: ETAPAS, totais: byEtapa })
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const pacienteId = str(req.body?.['pacienteId'])
    const medicoId = str(req.body?.['medicoId'])
    const procedimento = str(req.body?.['procedimento'])
    if (!pacienteId) return sendError(res, 400, 'Informe o paciente.')
    if (!medicoId) return sendError(res, 400, 'Informe o médico.')
    if (procedimento.length < 2) return sendError(res, 400, 'Informe o procedimento.')
    // Regra de negócio: paciente e médico precisam pertencer ao mesmo usuário.
    const [paciente, medico] = await Promise.all([
      tb_pacientes.findOne({ id: pacienteId, userId }).lean(),
      tb_medicos.findOne({ id: medicoId, userId }).lean(),
    ])
    if (!paciente) return sendError(res, 400, 'Paciente não encontrado.')
    if (!medico) return sendError(res, 400, 'Médico não encontrado.')
    const envioRaw = str(req.body?.['envio'])
    const envio: 'plataforma' | 'email' | null =
      envioRaw === 'plataforma' || envioRaw === 'email' ? envioRaw : null
    const dataPrevista = parseDate(req.body?.['dataPrevista'])
    if (dataPrevista) {
      const bloqueio = await mensagemBloqueio(userId, medicoId, dataPrevista)
      if (bloqueio) return sendError(res, 409, bloqueio, { code: 'AGENDA_BLOQUEADA' })
    }
    const created = await tb_cirurgias.create({
      userId,
      pacienteId,
      medicoId,
      procedimento,
      hospital: str(req.body?.['hospital']) || null,
      dataPrevista,
      etapa: 'solicitacao',
      status: 'ativa',
      solicitacao: 'pendente',
      tipo: str(req.body?.['tipo']) === 'urgencia' ? 'urgencia' : 'eletiva',
      cobranca: 'pendente',
      guia: str(req.body?.['guia']) || null,
      validadeAut: parseDate(req.body?.['validadeAut']),
      envio,
      repasse: str(req.body?.['repasse']) || null,
      observacoes: str(req.body?.['observacoes']) || null,
      temOpme: req.body?.['temOpme'] === true || req.body?.['temOpme'] === 'true',
    })
    await logEvolucao(userId, created.id, 'Solicitação criada.')
    return sendData(res, created.toObject(), 201)
  }

  static async advance(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const etapa = str(req.body?.['etapa']) as EtapaCirurgia
    if (!ETAPAS.includes(etapa)) return sendError(res, 400, 'Etapa inválida.')
    const updated = await tb_cirurgias
      .findOneAndUpdate({ id: cirurgiaId, userId }, { $set: { etapa } }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Cirurgia não encontrada.')
    await logEvolucao(userId, cirurgiaId, `Etapa movida para ${etapa}.`)
    return sendData(res, updated)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const existente = await tb_cirurgias.findOne({ id: cirurgiaId, userId }).lean()
    if (!existente) return sendError(res, 404, 'Cirurgia não encontrada.')
    const patch: Record<string, unknown> = {}
    for (const key of ['procedimento', 'hospital', 'observacoes', 'guia', 'repasse', 'motivo'] as const) {
      if (req.body?.[key] !== undefined) {
        const value = str(req.body[key])
        if (key === 'procedimento' && value.length < 2) {
          return sendError(res, 400, 'Informe o procedimento.')
        }
        patch[key] = value || null
      }
    }
    if (req.body?.['status'] !== undefined) {
      const status = str(req.body['status'])
      if (!['ativa', 'concluida', 'cancelada'].includes(status)) {
        return sendError(res, 400, 'Status inválido.')
      }
      patch['status'] = status
    }
    if (req.body?.['envio'] !== undefined) {
      const envio = str(req.body['envio'])
      if (envio && !['plataforma', 'email'].includes(envio)) {
        return sendError(res, 400, 'Envio inválido (plataforma|email).')
      }
      patch['envio'] = envio || null
    }
    const tipo = str(req.body?.['tipo'])
    if (tipo) {
      if (!['eletiva', 'urgencia'].includes(tipo)) return sendError(res, 400, 'Tipo inválido.')
      patch['tipo'] = tipo
    }
    if (req.body?.['temOpme'] !== undefined) {
      patch['temOpme'] = req.body['temOpme'] === true || req.body['temOpme'] === 'true'
    }
    if (req.body?.['dataPrevista'] !== undefined) {
      const dataPrevista = parseDate(req.body['dataPrevista'])
      if (dataPrevista) {
        const bloqueio = await mensagemBloqueio(userId, existente.medicoId, dataPrevista)
        if (bloqueio) return sendError(res, 409, bloqueio, { code: 'AGENDA_BLOQUEADA' })
      }
      patch['dataPrevista'] = dataPrevista
    }
    if (req.body?.['validadeAut'] !== undefined) {
      patch['validadeAut'] = parseDate(req.body['validadeAut'])
    }
    const updated = await tb_cirurgias
      .findOneAndUpdate({ id: cirurgiaId, userId }, { $set: patch }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Cirurgia não encontrada.')
    if (req.body?.['temOpme'] !== undefined) {
      await logEvolucao(userId, cirurgiaId, `OPME alterado para ${updated.temOpme ? 'sim' : 'não'}.`)
    }
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    // Regra de negócio: cirurgia com autorizações, OPME ou agendamentos não pode ser
    // excluída (rastro do fluxo). Remova os vínculos ou cancele a cirurgia.
    const [autorizacoes, opme, agenda] = await Promise.all([
      tb_autorizacoes.countDocuments({ cirurgiaId, userId }),
      tb_opme.countDocuments({ cirurgiaId, userId }),
      tb_agendamentos.countDocuments({ cirurgiaId, userId }),
    ])
    if (autorizacoes > 0 || opme > 0 || agenda > 0) {
      return sendError(
        res,
        409,
        'Cirurgia possui autorizações, OPME ou agendamentos vinculados. Remova os vínculos antes de excluir ou cancele a cirurgia.',
      )
    }
    const removed = await tb_cirurgias.findOneAndDelete({ id: cirurgiaId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Cirurgia não encontrada.')
    return sendData(res, { message: 'Cirurgia removida.' })
  }
}
