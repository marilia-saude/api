import type { Request, Response } from 'express'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { matchesSearch } from '../../helpers/search.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseSexo(value: unknown): 'masculino' | 'feminino' | 'outro' | null {
  const raw = str(value).toLowerCase()
  return raw === 'masculino' || raw === 'feminino' || raw === 'outro' ? raw : null
}

export default class PacienteController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const search = str(req.query['search'])
    const convenio = str(req.query['convenio']).toLowerCase()
    const medicoId = str(req.query['medicoId'])
    const [todos, medicos] = await Promise.all([
      tb_pacientes.find({ userId }).sort({ nome: 1 }).limit(2000).lean(),
      tb_medicos.find({ userId }).select({ id: 1, nome: 1 }).lean(),
    ])
    const medicoMap = new Map(medicos.map((m) => [m.id, m.nome]))
    const pacientes = todos
      .map((p) => ({ ...p, medicoNome: p.medicoId ? medicoMap.get(p.medicoId) ?? null : null }))
      .filter((p) => {
        if (convenio && (p.convenio ?? '').toLowerCase() !== convenio) return false
        if (medicoId && p.medicoId !== medicoId) return false
        if (!search) return true
        return matchesSearch(
          [p.nome, p.cpf, p.carteirinha, p.convenio, p.telefone, p.observacoes, p.medicoNome, p.email, p.celular, p.whatsapp, p.rne, p.passaporte],
          search,
        )
      })
    return sendData(res, pacientes)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const nome = str(req.body?.['nome'])
    if (nome.length < 2) return sendError(res, 400, 'Informe o nome do paciente.')
    const medicoId = str(req.body?.['medicoId']) || null
    if (medicoId) {
      const medico = await tb_medicos.exists({ id: medicoId, userId })
      if (!medico) return sendError(res, 400, 'Médico responsável não encontrado.')
    }
    const created = await tb_pacientes.create({
      userId,
      nome,
      cpf: str(req.body?.['cpf']) || null,
      carteirinha: str(req.body?.['carteirinha']) || null,
      dataNascimento: parseDate(req.body?.['dataNascimento']),
      convenio: str(req.body?.['convenio']) || null,
      telefone: str(req.body?.['telefone']) || null,
      sexo: parseSexo(req.body?.['sexo']),
      rne: str(req.body?.['rne']) || null,
      passaporte: str(req.body?.['passaporte']) || null,
      plano: str(req.body?.['plano']) || null,
      email: str(req.body?.['email']).toLowerCase() || null,
      celular: str(req.body?.['celular']) || null,
      whatsapp: str(req.body?.['whatsapp']) || null,
      medicoId,
      observacoes: str(req.body?.['observacoes']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const pacienteId = str(req.params['pacienteId'])
    const patch: Record<string, unknown> = {}
    if (req.body?.['nome'] !== undefined) {
      const nome = str(req.body['nome'])
      if (nome.length < 2) return sendError(res, 400, 'Informe o nome do paciente.')
      patch['nome'] = nome
    }
    for (const key of ['cpf', 'carteirinha', 'convenio', 'telefone', 'medicoId', 'observacoes', 'rne', 'passaporte', 'plano', 'celular', 'whatsapp'] as const) {
      if (req.body?.[key] !== undefined) patch[key] = str(req.body[key]) || null
    }
    if (req.body?.['email'] !== undefined) patch['email'] = str(req.body['email']).toLowerCase() || null
    if (req.body?.['sexo'] !== undefined) patch['sexo'] = parseSexo(req.body['sexo'])
    if (req.body?.['medicoId']) {
      const medico = await tb_medicos.exists({ id: str(req.body['medicoId']), userId })
      if (!medico) return sendError(res, 400, 'Médico responsável não encontrado.')
    }
    if (req.body?.['dataNascimento'] !== undefined) {
      patch['dataNascimento'] = parseDate(req.body['dataNascimento'])
    }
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
