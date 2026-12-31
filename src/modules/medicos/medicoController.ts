import type { Request, Response } from 'express'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_users from '../../domain/schemas/tb_users.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { matchesSearch, parseDayEnd, parseDayStart } from '../../helpers/search.ts'

/** Normaliza o CRM: remove prefixo "CRM", espaços, máscara e pontuação; maiúsculas. */
export function normalizarCrm(value: unknown): string {
  return str(value)
    .toUpperCase()
    .replace(/^CRM[\s:./-]*/i, '')
    .replace(/[^A-Z0-9]/g, '')
}

export function normalizarUf(value: unknown): string {
  return str(value).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2)
}

/**
 * Procura conflito de CRM (mesmo número + UF normalizados) no tenant.
 * Devolve a mensagem amigável citando o médico já cadastrado, ou null.
 */
async function conflitoCrm(
  userId: string,
  crm: string,
  uf: string,
  ignorarId?: string,
): Promise<string | null> {
  const crmNorm = normalizarCrm(crm)
  const ufNorm = normalizarUf(uf)
  const medicos = await tb_medicos
    .find({ userId })
    .select({ id: 1, nome: 1, crm: 1, uf: 1 })
    .lean()
  const conflito = medicos.find(
    (m) =>
      m.id !== ignorarId &&
      normalizarCrm(m.crm) === crmNorm &&
      normalizarUf(m.uf) === ufNorm,
  )
  if (!conflito) return null
  return `Já existe um médico cadastrado com o CRM ${crmNorm}/${ufNorm}: ${conflito.nome}. Confira e corrija o CRM desse médico antes de cadastrar outro.`
}

export default class MedicoController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const search = str(req.query['search'])
    const especialidade = str(req.query['especialidade']).toLowerCase()
    const status = str(req.query['status']).toLowerCase()
    const dataInicioRaw = str(req.query['dataInicio'])
    const dataFimRaw = str(req.query['dataFim'])
    const dataInicio = dataInicioRaw ? parseDayStart(dataInicioRaw) : null
    const dataFim = dataFimRaw ? parseDayEnd(dataFimRaw) : null
    const ordenar = str(req.query['sort']).toLowerCase()
    const todos = await tb_medicos.find({ userId }).sort({ nome: 1 }).limit(1000).lean()
    const medicos = todos.filter((m) => {
      if (especialidade && (m.especialidade ?? '').toLowerCase() !== especialidade) return false
      if (status === 'ativo' && !m.ativo) return false
      if (status === 'inativo' && m.ativo) return false
      const criadoEm = m.createdAt ? new Date(m.createdAt) : null
      if (dataInicio) {
        if (!criadoEm || criadoEm.getTime() < dataInicio.getTime()) return false
      }
      if (dataFim) {
        if (!criadoEm || criadoEm.getTime() > dataFim.getTime()) return false
      }
      if (!search) return true
      return matchesSearch(
        [m.nome, m.crm, `${m.crm}/${m.uf}`, m.uf, m.especialidade, m.telefone, m.email],
        search,
      )
    })
    if (ordenar === 'recentes') {
      medicos.sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime())
    } else if (ordenar === 'antigos') {
      medicos.sort((a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime())
    }
    return sendData(res, medicos)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const nome = str(req.body?.['nome'])
    const crm = normalizarCrm(req.body?.['crm'])
    const uf = normalizarUf(req.body?.['uf'])
    const especialidade = str(req.body?.['especialidade'])
    if (nome.length < 2) return sendError(res, 400, 'Informe o nome do médico.')
    if (!crm) return sendError(res, 400, 'Informe o CRM.')
    if (!uf) return sendError(res, 400, 'Informe a UF do CRM.')
    if (uf.length > 2) return sendError(res, 400, 'UF deve ter 2 letras.')
    if (!especialidade) return sendError(res, 400, 'Informe a especialidade.')
    const conflito = await conflitoCrm(userId, crm, uf)
    if (conflito) return sendError(res, 409, conflito, { code: 'CRM_DUPLICADO' })
    let created
    try {
      created = await tb_medicos.create({
      userId,
      nome,
      crm,
      uf,
      especialidade,
        telefone: str(req.body?.['telefone']) || null,
        email: str(req.body?.['email']) || null,
        ativo: req.body?.['ativo'] === undefined ? true : Boolean(req.body?.['ativo']),
      })
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        const message = await conflitoCrm(userId, crm, uf)
        return sendError(
          res,
          409,
          message ?? `Já existe um médico cadastrado com o CRM ${crm}/${uf}. Confira e corrija o CRM desse médico antes de cadastrar outro.`,
          { code: 'CRM_DUPLICADO' },
        )
      }
      throw error
    }
    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const medicoId = str(req.params['medicoId'])
    const existente = await tb_medicos.findOne({ id: medicoId, userId }).lean()
    if (!existente) return sendError(res, 404, 'Médico não encontrado.')
    const patch: Record<string, unknown> = {}
    if (req.body?.['nome'] !== undefined) {
      const nome = str(req.body['nome'])
      if (nome.length < 2) return sendError(res, 400, 'Informe o nome do médico.')
      patch['nome'] = nome
    }
    if (req.body?.['crm'] !== undefined) {
      const crm = normalizarCrm(req.body['crm'])
      if (!crm) return sendError(res, 400, 'Informe o CRM.')
      patch['crm'] = crm
    }
    if (req.body?.['uf'] !== undefined) {
      const uf = normalizarUf(req.body['uf'])
      if (!uf) return sendError(res, 400, 'Informe a UF do CRM.')
      if (uf.length > 2) return sendError(res, 400, 'UF deve ter 2 letras.')
      patch['uf'] = uf
    }
    if (patch['crm'] !== undefined || patch['uf'] !== undefined) {
      const crmFinal = String(patch['crm'] ?? existente.crm)
      const ufFinal = String(patch['uf'] ?? existente.uf)
      const conflito = await conflitoCrm(userId, crmFinal, ufFinal, medicoId)
      if (conflito) return sendError(res, 409, conflito, { code: 'CRM_DUPLICADO' })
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
    const [pacientes, cirurgias, usuarios] = await Promise.all([
      tb_pacientes.countDocuments({ medicoId, userId }),
      tb_cirurgias.countDocuments({ medicoId, userId }),
      tb_users.countDocuments({ type: 'medico', medicoId, ownerUserId: userId }),
    ])
    if (usuarios > 0 || pacientes > 0 || cirurgias > 0) {
      return sendError(
        res,
        409,
        usuarios > 0
          ? 'Médico vinculado a um usuário de acesso e não pode ser excluído. Desative o cadastro ou remova o vínculo do usuário.'
          : 'Médico possui vínculos (pacientes/cirurgias) e não pode ser excluído. Desative o cadastro.',
      )
    }
    const removed = await tb_medicos.findOneAndDelete({ id: medicoId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Médico não encontrado.')
    return sendData(res, { message: 'Médico removido.' })
  }
}
