import type { Request, Response } from 'express'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

export default class MedicoController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const search = str(req.query['search'])
    const filter: Record<string, unknown> = { userId }
    if (search) filter['nome'] = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
    const medicos = await tb_medicos.find(filter).sort({ nome: 1 }).limit(500).lean()
    return sendData(res, medicos)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const nome = str(req.body?.['nome'])
    const crm = str(req.body?.['crm'])
    const uf = str(req.body?.['uf']).toUpperCase()
    const especialidade = str(req.body?.['especialidade'])
    if (nome.length < 2) return sendError(res, 400, 'Informe o nome do médico.')
    if (!crm) return sendError(res, 400, 'Informe o CRM.')
    if (!uf) return sendError(res, 400, 'Informe a UF do CRM.')
    if (!especialidade) return sendError(res, 400, 'Informe a especialidade.')
    const created = await tb_medicos.create({
      userId,
      nome,
      crm,
      uf,
      especialidade,
      telefone: str(req.body?.['telefone']) || null,
      email: str(req.body?.['email']) || null,
    })
    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const medicoId = str(req.params['medicoId'])
    const patch: Record<string, unknown> = {}
    for (const key of ['nome', 'crm', 'uf', 'especialidade', 'telefone', 'email'] as const) {
      const value = str(req.body?.[key])
      if (value) patch[key] = key === 'uf' ? value.toUpperCase() : value
    }
    if (req.body?.['ativo'] !== undefined) patch['ativo'] = Boolean(req.body?.['ativo'])
    const updated = await tb_medicos.findOneAndUpdate({ id: medicoId, userId }, { $set: patch }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Médico não encontrado.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const medicoId = str(req.params['medicoId'])
    // Regra de negócio: médico com pacientes ou cirurgias vinculados não pode ser
    // excluído (trilha de auditoria clínica). Desative (ativo=false) em vez disso.
    const [pacientes, cirurgias] = await Promise.all([
      tb_pacientes.countDocuments({ medicoId, userId }),
      tb_cirurgias.countDocuments({ medicoId, userId }),
    ])
    if (pacientes > 0 || cirurgias > 0) {
      return sendError(res, 409, 'Médico possui vínculos (pacientes/cirurgias) e não pode ser excluído. Desative o cadastro.')
    }
    const removed = await tb_medicos.findOneAndDelete({ id: medicoId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Médico não encontrado.')
    return sendData(res, { message: 'Médico removido.' })
  }
}
