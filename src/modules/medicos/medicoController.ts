import type { Request, Response } from 'express'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { matchesSearch } from '../../helpers/search.ts'

export default class MedicoController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const search = str(req.query['search'])
    const especialidade = str(req.query['especialidade']).toLowerCase()
    const status = str(req.query['status']).toLowerCase()
    const todos = await tb_medicos.find({ userId }).sort({ nome: 1 }).limit(1000).lean()
    const medicos = todos.filter((m) => {
      if (especialidade && (m.especialidade ?? '').toLowerCase() !== especialidade) return false
      if (status === 'ativo' && !m.ativo) return false
      if (status === 'inativo' && m.ativo) return false
      if (!search) return true
      return matchesSearch(
        [m.nome, m.crm, `${m.crm}/${m.uf}`, m.uf, m.especialidade, m.telefone, m.email],
        search,
      )
    })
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
    if (uf.length > 2) return sendError(res, 400, 'UF deve ter 2 letras.')
    if (!especialidade) return sendError(res, 400, 'Informe a especialidade.')
    const created = await tb_medicos.create({
      userId,
      nome,
      crm,
      uf,
      especialidade,
      telefone: str(req.body?.['telefone']) || null,
      email: str(req.body?.['email']) || null,
      ativo: req.body?.['ativo'] === undefined ? true : Boolean(req.body?.['ativo']),
    })
    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const medicoId = str(req.params['medicoId'])
    const patch: Record<string, unknown> = {}
    if (req.body?.['nome'] !== undefined) {
      const nome = str(req.body['nome'])
      if (nome.length < 2) return sendError(res, 400, 'Informe o nome do médico.')
      patch['nome'] = nome
    }
    if (req.body?.['crm'] !== undefined) {
      const crm = str(req.body['crm'])
      if (!crm) return sendError(res, 400, 'Informe o CRM.')
      patch['crm'] = crm
    }
    if (req.body?.['uf'] !== undefined) {
      const uf = str(req.body['uf']).toUpperCase()
      if (!uf) return sendError(res, 400, 'Informe a UF do CRM.')
      if (uf.length > 2) return sendError(res, 400, 'UF deve ter 2 letras.')
      patch['uf'] = uf
    }
    if (req.body?.['especialidade'] !== undefined) {
      const especialidade = str(req.body['especialidade'])
      if (!especialidade) return sendError(res, 400, 'Informe a especialidade.')
      patch['especialidade'] = especialidade
    }
    for (const key of ['telefone', 'email'] as const) {
      if (req.body?.[key] !== undefined) patch[key] = str(req.body[key]) || null
    }
    if (req.body?.['ativo'] !== undefined) patch['ativo'] = Boolean(req.body['ativo'])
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
