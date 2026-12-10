import bcrypt from 'bcrypt'
import type { Request, Response } from 'express'
import tb_users from '../../domain/schemas/tb_users.ts'
import tb_plans from '../../domain/schemas/tb_plans.ts'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import tb_transactions from '../../domain/schemas/tb_transactions.ts'
import tb_budgets from '../../domain/schemas/tb_budgets.ts'
import tb_goals from '../../domain/schemas/tb_goals.ts'
import tb_projects from '../../domain/schemas/tb_projects.ts'
import tb_tasks from '../../domain/schemas/tb_tasks.ts'
import tb_orders from '../../domain/schemas/tb_orders.ts'
import { authUserId, isEmail, sendData, sendError, str } from '../../helpers/http.ts'
import { seedDefaultCategories, toPublicUser } from '../auth/authService.ts'
import { normalizePlanCode } from '../../constants/planAccess.ts'
import type { AccessType } from '../../constants/access.ts'

interface UserRecord {
  id: string
  name: string
  email: string
  passwordHash: string
  type?: AccessType
  role?: AccessType
  status?: 'active' | 'inactive' | 'blocked'
  emailVerified?: boolean
  plan?: string
  createdAt: Date
}

const USER_STATUSES: Array<'active' | 'inactive' | 'blocked'> = ['active', 'inactive', 'blocked']
const USER_TYPES: AccessType[] = ['user', 'admin', 'assistent']

async function planExists(plan: string): Promise<boolean> {
  if (plan === 'free') return true
  const found = await tb_plans.findOne({ code: plan }).lean()
  return Boolean(found)
}

function toAdminUser(user: UserRecord) {
  return {
    ...toPublicUser(user),
    status: user.status === 'blocked' ? 'blocked' : user.status === 'inactive' ? 'inactive' : 'active',
    emailVerified: user.emailVerified !== false,
    createdAt: user.createdAt,
  }
}

export default class UserController {
  static async me(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const found = await tb_users.findOne({ id: userId }).lean()
    if (!found) return sendError(res, 404, 'Usuário não encontrado.')

    return sendData(res, toPublicUser(found as unknown as UserRecord))
  }

  static async updateMe(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const name = str(req.body['name'])
    if (name.length < 2) return sendError(res, 400, 'Informe um nome válido.')

    const updated = await tb_users.findOneAndUpdate({ id: userId }, { $set: { name } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Usuário não encontrado.')

    return sendData(res, toPublicUser(updated as unknown as UserRecord))
  }

  static async updatePassword(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const newPassword = str(req.body['newPassword'])

    if (newPassword.length < 8) return sendError(res, 400, 'A nova senha deve ter pelo menos 8 caracteres.')

    const found = await tb_users.findOne({ id: userId }).lean()
    if (!found) return sendError(res, 404, 'Usuário não encontrado.')

    const passwordHash = await bcrypt.hash(newPassword, 10)
    await tb_users.updateOne({ id: userId }, { $set: { passwordHash } })

    return sendData(res, { message: 'Senha atualizada com sucesso.' })
  }

  static async deleteMe(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    await Promise.all([
      tb_transactions.deleteMany({ userId }),
      tb_budgets.deleteMany({ userId }),
      tb_goals.deleteMany({ userId }),
      tb_tasks.deleteMany({ userId }),
      tb_projects.deleteMany({ userId }),
      tb_categories.deleteMany({ userId }),
      tb_orders.deleteMany({ userId }),
    ])
    await tb_users.deleteOne({ id: userId })

    return sendData(res, { message: 'Conta removida.' })
  }

  static async listAll(_req: Request, res: Response): Promise<Response> {
    const users = await tb_users.find().sort({ createdAt: -1 }).limit(500).lean()

    return sendData(
      res,
      users.map((user) => toAdminUser(user as unknown as UserRecord)),
    )
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const name = str(req.body['name'])
    const email = str(req.body['email']).toLowerCase()
    const password = str(req.body['password'])
    const plan = normalizePlanCode(str(req.body['plan']))
    const status = USER_STATUSES.includes(str(req.body['status']) as 'active' | 'inactive' | 'blocked')
      ? (str(req.body['status']) as 'active' | 'inactive' | 'blocked')
      : 'active'
    const type: AccessType = str(req.body['type']) === 'admin' ? 'admin' : str(req.body['type']) === 'assistent' ? 'assistent' : 'user'

    if (name.length < 2) return sendError(res, 400, 'Informe o nome do usuário.')
    if (!isEmail(email)) return sendError(res, 400, 'Informe um e-mail válido.')
    if (password.length < 8) return sendError(res, 400, 'A senha deve ter pelo menos 8 caracteres.')
    if (!(await planExists(plan))) return sendError(res, 400, 'Informe um plano válido.')
    if (!USER_TYPES.includes(type)) return sendError(res, 400, 'Tipo inválido.')

    const existing = await tb_users.findOne({ email }).lean()
    if (existing) return sendError(res, 409, 'Já existe uma conta com este e-mail.')

    const passwordHash = await bcrypt.hash(password, 10)
    const created = await tb_users.create({
      name,
      email,
      passwordHash,
      type,
      status,
      plan,
      emailVerified: true,
      manualAccess: plan !== 'free',
      planSource: 'admin',
      planUpdatedAt: new Date(),
    })

    await seedDefaultCategories(created.id)
    return sendData(res, toAdminUser(created.toObject() as unknown as UserRecord), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = str(req.params['userId'])
    const found = await tb_users.findOne({ id: userId }).lean()
    if (!found) return sendError(res, 404, 'Usuário não encontrado.')

    const patch: Record<string, unknown> = {}

    if ('name' in req.body) {
      const name = str(req.body['name'])
      if (name.length < 2) return sendError(res, 400, 'Informe o nome do usuário.')
      patch['name'] = name
    }

    if ('email' in req.body) {
      const email = str(req.body['email']).toLowerCase()
      if (!isEmail(email)) return sendError(res, 400, 'Informe um e-mail válido.')
      const duplicate = await tb_users.findOne({ email, id: { $ne: userId } }).lean()
      if (duplicate) return sendError(res, 409, 'Já existe uma conta com este e-mail.')
      patch['email'] = email
    }

    if ('password' in req.body && str(req.body['password'])) {
      const password = str(req.body['password'])
      if (password.length < 8) return sendError(res, 400, 'A senha deve ter pelo menos 8 caracteres.')
      patch['passwordHash'] = await bcrypt.hash(password, 10)
      patch['resetTokenHash'] = null
      patch['resetTokenExpires'] = null
    }

    if ('plan' in req.body) {
      const plan = normalizePlanCode(str(req.body['plan']))
      if (!(await planExists(plan))) return sendError(res, 400, 'Informe um plano válido.')
      patch['plan'] = plan
      patch['manualAccess'] = plan !== 'free'
      patch['planSource'] = 'admin'
      patch['planUpdatedAt'] = new Date()
    }

    if ('type' in req.body) {
      const rawType = str(req.body['type'])
      if (!USER_TYPES.includes(rawType as AccessType)) return sendError(res, 400, 'Tipo inválido. Use admin, user ou assistent.')
      const type = rawType as AccessType
      if (type !== 'admin' && userId === req.auth?.sub) {
        return sendError(res, 400, 'Você não pode remover o próprio acesso de administrador.')
      }
      const currentType = (found as unknown as { type?: string; role?: string }).type ??
        (found as unknown as { role?: string }).role
      if (currentType === 'admin' && type !== 'admin') {
        // Ao deixar de ser admin, perde a liberação implícita de administrador.
        patch['manualAccess'] = false
      }
      patch['type'] = type
    }

    if ('status' in req.body) {
      const status = str(req.body['status'])
      if (!USER_STATUSES.includes(status as 'active' | 'inactive' | 'blocked')) {
        return sendError(res, 400, 'Status inválido.')
      }
      if (status === 'blocked' && userId === req.auth?.sub) {
        return sendError(res, 400, 'Você não pode desativar a própria conta.')
      }
      patch['status'] = status
    }

    const updated = await tb_users.findOneAndUpdate({ id: userId }, { $set: patch }, { new: true }).lean()
    return sendData(res, toAdminUser(updated as unknown as UserRecord))
  }

  static async setStatus(req: Request, res: Response): Promise<Response> {
    const userId = str(req.params['userId'])
    const status = str(req.body['status'])
    if (!USER_STATUSES.includes(status as 'active' | 'inactive' | 'blocked')) {
      return sendError(res, 400, 'Status inválido.')
    }
    if (status === 'blocked' && userId === req.auth?.sub) {
      return sendError(res, 400, 'Você não pode desativar a própria conta.')
    }

    const updated = await tb_users
      .findOneAndUpdate({ id: userId }, { $set: { status } }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Usuário não encontrado.')

    return sendData(res, toAdminUser(updated as unknown as UserRecord))
  }

  static async setPassword(req: Request, res: Response): Promise<Response> {
    const userId = str(req.params['userId'])
    const password = str(req.body['newPassword'])

    if (password.length < 8) return sendError(res, 400, 'A nova senha deve ter pelo menos 8 caracteres.')

    const found = await tb_users.findOne({ id: userId }).lean()
    if (!found) return sendError(res, 404, 'Usuário não encontrado.')

    const passwordHash = await bcrypt.hash(password, 10)
    await tb_users.updateOne(
      { id: userId },
      { $set: { passwordHash, resetTokenHash: null, resetTokenExpires: null } },
    )

    return sendData(res, { message: 'Senha atualizada. Informe a nova senha ao usuário.' })
  }

  static async setPlan(req: Request, res: Response): Promise<Response> {
    const userId = str(req.params['userId'])
    const plan = normalizePlanCode(str(req.body['plan']))

    if (!(await planExists(plan))) return sendError(res, 400, 'Informe um plano válido.')

    // Concessão manual do admin: não expira por assinatura. Para planos pagos,
    // marca manualAccess; para free, limpa.
    const updated = await tb_users
      .findOneAndUpdate(
        { id: userId },
        {
          $set: {
            plan,
            manualAccess: plan !== 'free',
            planSource: 'admin',
            planUpdatedAt: new Date(),
          },
        },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Usuário não encontrado.')
    return sendData(res, toPublicUser(updated as unknown as UserRecord))
  }
}
