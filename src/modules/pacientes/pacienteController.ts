import type { Request, Response } from 'express'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export default class PacienteController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const search = str(req.query['search'])
    const filter: Record<string, unknown> = { userId }
    if (search) filter['nome'] = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
    const pacientes = await tb_pacientes.find(filter).sort({ nome: 1 }).limit(1000).lean()
    return sendData(res, pacientes)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const nome = str(req.body?.['nome'])
    if (nome.length < 2) return sendError(res, 400, 'Informe o nome do paciente.')
    const created = await tb_pacientes.create({
      userId,
      nome,
      cpf: str(req.body?.['cpf']) || null,
      dataNascimento: parseDate(req.body?.['dataNascimento']),
      convenio: str(req.body?.['convenio']) || null,
      telefone: str(req.body?.['telefone']) || null,
      medicoId: str(req.body?.['medicoId']) || null,
      observacoes: str(req.body?.['observacoes']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const pacienteId = str(req.params['pacienteId'])
    const patch: Record<string, unknown> = {}
    for (const key of ['nome', 'cpf', 'convenio', 'telefone', 'medicoId', 'observacoes'] as const) {
      const value = str(req.body?.[key])
      if (value) patch[key] = value
    }
    const dataNascimento = parseDate(req.body?.['dataNascimento'])
    if (dataNascimento) patch['dataNascimento'] = dataNascimento
    const updated = await tb_pacientes.findOneAndUpdate({ id: pacienteId, userId }, { $set: patch }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Paciente não encontrado.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const pacienteId = str(req.params['pacienteId'])
    // Regra de negócio: paciente com cirurgias não pode ser excluído (histórico clínico).
    const cirurgias = await tb_cirurgias.countDocuments({ pacienteId, userId })
    if (cirurgias > 0) {
      return sendError(res, 409, 'Paciente possui cirurgias registradas e não pode ser excluído.')
    }
    const removed = await tb_pacientes.findOneAndDelete({ id: pacienteId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Paciente não encontrado.')
    return sendData(res, { message: 'Paciente removido.' })
  }
}
