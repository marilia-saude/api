import bcrypt from 'bcrypt'
import type { Request, Response } from 'express'
import tb_users from '../../domain/schemas/tb_users.ts'
import tb_devices from '../../domain/schemas/tb_devices.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_plans from '../../domain/schemas/tb_plans.ts'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import tb_transactions from '../../domain/schemas/tb_transactions.ts'
import tb_budgets from '../../domain/schemas/tb_budgets.ts'
import tb_goals from '../../domain/schemas/tb_goals.ts'
import tb_projects from '../../domain/schemas/tb_projects.ts'
import tb_tasks from '../../domain/schemas/tb_tasks.ts'
import tb_orders from '../../domain/schemas/tb_orders.ts'
import { authSub, authUserId, isEmail, sendData, sendError, str } from '../../helpers/http.ts'
import { seedDefaultCategories, toPublicUser } from '../auth/authService.ts'
import { normalizePlanCode } from '../../constants/planAccess.ts'
import { ACCESS_TYPES, type AccessType } from '../../constants/access.ts'

interface UserRecord {
  id: string
  name: string
  email: string
  passwordHash: string
  type?: AccessType
  role?: AccessType
  status?: 'active' | 'inactive' | 'blocked'
  ownerUserId?: string | null
  medicoId?: string | null
  emailVerified?: boolean
  plan?: string
  twoFactorEnabled?: boolean
  createdAt: Date
}

const USER_STATUSES: Array<'active' | 'inactive' | 'blocked'> = ['active', 'inactive', 'blocked']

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
    medicoId: user.type === 'medico' ? (user.medicoId ?? null) : null,
    twoFactorEnabled: user.twoFactorEnabled !== false,
    createdAt: user.createdAt,
  }
}

/** Filtro de tenant: o próprio admin + os subordinados criados por ele. */
function tenantFilter(tenantId: string): Record<string, unknown> {
  return { $or: [{ id: tenantId }, { ownerUserId: tenantId }] }
}

async function findTenantUser(tenantId: string, userId: string) {
  return tb_users.findOne({ ...tenantFilter(tenantId), id: userId }).lean()
}

async function validarMedicoVinculo(
  tenantId: string,
  medicoId: string,
  ignorarUserId?: string,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  if (!medicoId) return { ok: false, status: 400, message: 'Selecione o médico vinculado a este usuário.' }
  const medico = await tb_medicos.findOne({ id: medicoId, userId: tenantId }).select({ id: 1 }).lean()
  if (!medico) return { ok: false, status: 400, message: 'Médico não encontrado.' }
  const filter: Record<string, unknown> = { type: 'medico', medicoId, ...tenantFilter(tenantId) }
  if (ignorarUserId) filter['id'] = { $ne: ignorarUserId }
  const linked = await tb_users.findOne(filter).select({ id: 1 }).lean()
  if (linked) return { ok: false, status: 409, message: 'Este médico já está vinculado a outro usuário.' }
  return { ok: true }
}

function toDevice(device: Record<string, unknown>) {
  // Nunca devolve dados técnicos internos do banco além do necessário para a tela.
  return {
    id: String(device['id'] ?? ''),
    deviceId: String(device['deviceId'] ?? ''),
    name: String(device['name'] ?? 'Computador'),
    status: String(device['status'] ?? 'pending'),
    userAgent: (device['userAgent'] as string | null) ?? null,
    lastSeenAt: device['lastSeenAt'] ?? null,
    authorizedAt: device['authorizedAt'] ?? null,
    revokedAt: device['revokedAt'] ?? null,
    createdAt: device['createdAt'] ?? null,
    updatedAt: device['updatedAt'] ?? null,
  }
}

export default class UserController {
  static async me(req: Request, res: Response): Promise<Response> {
    const userId = authSub(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const found = await tb_users.findOne({ id: userId }).lean()
    if (!found) return sendError(res, 404, 'Usuário não encontrado.')

    return sendData(res, toPublicUser(found as unknown as UserRecord))
  }

  static async updateMe(req: Request, res: Response): Promise<Response> {
    const userId = authSub(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const name = str(req.body['name'])
    if (name.length < 2) return sendError(res, 400, 'Informe um nome válido.')

    const updated = await tb_users.findOneAndUpdate({ id: userId }, { $set: { name } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Usuário não encontrado.')

    return sendData(res, toPublicUser(updated as unknown as UserRecord))
  }

  static async updatePassword(req: Request, res: Response): Promise<Response> {
    const userId = authSub(req)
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
    const userId = authSub(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    await Promise.all([
      tb_transactions.deleteMany({ userId }),
      tb_budgets.deleteMany({ userId }),
      tb_goals.deleteMany({ userId }),
      tb_tasks.deleteMany({ userId }),
      tb_projects.deleteMany({ userId }),
      tb_categories.deleteMany({ userId }),
      tb_orders.deleteMany({ userId }),
      tb_devices.deleteMany({ userAccountId: userId }),
    ])
    await tb_users.deleteOne({ id: userId })

    return sendData(res, { message: 'Conta removida.' })
  }

  static async listAll(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const users = await tb_users
      .find(tenantFilter(tenantId))
      .sort({ createdAt: -1 })
      .limit(500)
      .lean()

    return sendData(
      res,
      users.map((user) => toAdminUser(user as unknown as UserRecord)),
    )
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const name = str(req.body['name'])
    const email = str(req.body['email']).toLowerCase()
    const password = str(req.body['password'])
    const plan = normalizePlanCode(str(req.body['plan']))
    const status = USER_STATUSES.includes(str(req.body['status']) as 'active' | 'inactive' | 'blocked')
      ? (str(req.body['status']) as 'active' | 'inactive' | 'blocked')
      : 'active'
    const rawType = str(req.body['type']) || 'user'
    const type: AccessType = ACCESS_TYPES.includes(rawType as AccessType) ? (rawType as AccessType) : 'user'
    const medicoId = str(req.body['medicoId'])

    if (name.length < 2) return sendError(res, 400, 'Informe o nome do usuário.')
    if (!isEmail(email)) return sendError(res, 400, 'Informe um e-mail válido.')
    if (password.length < 8) return sendError(res, 400, 'A senha deve ter pelo menos 8 caracteres.')
    if (!(await planExists(plan))) return sendError(res, 400, 'Informe um plano válido.')
    if (!ACCESS_TYPES.includes(type)) return sendError(res, 400, 'Tipo inválido.')
    if (type === 'medico') {
      const check = await validarMedicoVinculo(tenantId, medicoId)
      if (!check.ok) return sendError(res, check.status, check.message)
    }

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
      ownerUserId: tenantId,
      medicoId: type === 'medico' ? medicoId : null,
      emailVerified: true,
      twoFactorEnabled: true,
      manualAccess: plan !== 'free',
      planSource: 'admin',
      planUpdatedAt: new Date(),
    })

    await seedDefaultCategories(created.id)
    return sendData(res, toAdminUser(created.toObject() as unknown as UserRecord), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const userId = str(req.params['userId'])
    const found = await findTenantUser(tenantId, userId)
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

    const currentType = (found as unknown as { type?: string; role?: string }).type ??
      (found as unknown as { role?: string }).role
    let nextType: string = String(currentType ?? 'user')
    if ('type' in req.body) {
      const rawType = str(req.body['type'])
      if (!ACCESS_TYPES.includes(rawType as AccessType)) {
        return sendError(res, 400, 'Tipo inválido. Use admin, user, assistent ou medico.')
      }
      const type = rawType as AccessType
      if (type !== 'admin' && userId === authSub(req)) {
        return sendError(res, 400, 'Você não pode remover o próprio acesso de administrador.')
      }
      if (currentType === 'admin' && type !== 'admin') {
        // Ao deixar de ser admin, perde a liberação implícita de administrador.
        patch['manualAccess'] = false
      }
      patch['type'] = type
      nextType = type
    }

    if (nextType === 'medico') {
      const medicoId = 'medicoId' in req.body ? str(req.body['medicoId']) : String(found.medicoId ?? '')
      const check = await validarMedicoVinculo(tenantId, medicoId, userId)
      if (!check.ok) return sendError(res, check.status, check.message)
      patch['medicoId'] = medicoId
    } else if ('type' in req.body || 'medicoId' in req.body) {
      patch['medicoId'] = null
    }

    if ('status' in req.body) {
      const status = str(req.body['status'])
      if (!USER_STATUSES.includes(status as 'active' | 'inactive' | 'blocked')) {
        return sendError(res, 400, 'Status inválido.')
      }
      if (status === 'blocked' && userId === authSub(req)) {
        return sendError(res, 400, 'Você não pode desativar a própria conta.')
      }
      patch['status'] = status
      // Desativar ou bloquear revoga as sessões/dispositivos do usuário na hora.
      if (status !== 'active') {
        await tb_devices.updateMany(
          { userAccountId: userId, status: { $ne: 'revoked' } },
          { $set: { status: 'revoked', revokedAt: new Date(), revokedBy: authSub(req) } },
        )
      }
    }

    const updated = await tb_users
      .findOneAndUpdate({ id: userId, ...tenantFilter(tenantId) }, { $set: patch }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Usuário não encontrado.')
    return sendData(res, toAdminUser(updated as unknown as UserRecord))
  }

  static async setStatus(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const userId = str(req.params['userId'])
    const status = str(req.body['status'])
    if (!USER_STATUSES.includes(status as 'active' | 'inactive' | 'blocked')) {
      return sendError(res, 400, 'Status inválido.')
    }
    if (status === 'blocked' && userId === authSub(req)) {
      return sendError(res, 400, 'Você não pode desativar a própria conta.')
    }

    const updated = await tb_users
      .findOneAndUpdate(
        { id: userId, ...tenantFilter(tenantId) },
        { $set: { status } },
        { new: true },
      )
      .lean()
    if (!updated) return sendError(res, 404, 'Usuário não encontrado.')

    if (status !== 'active') {
      await tb_devices.updateMany(
        { userAccountId: userId, status: { $ne: 'revoked' } },
        { $set: { status: 'revoked', revokedAt: new Date(), revokedBy: authSub(req) } },
      )
    }

    return sendData(res, toAdminUser(updated as unknown as UserRecord))
  }

  static async setPassword(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const userId = str(req.params['userId'])
    const password = str(req.body['newPassword'])

    if (password.length < 8) return sendError(res, 400, 'A nova senha deve ter pelo menos 8 caracteres.')

    const found = await findTenantUser(tenantId, userId)
    if (!found) return sendError(res, 404, 'Usuário não encontrado.')

    const passwordHash = await bcrypt.hash(password, 10)
    await tb_users.updateOne(
      { id: userId },
      { $set: { passwordHash, resetTokenHash: null, resetTokenExpires: null } },
    )

    return sendData(res, { message: 'Senha atualizada. Informe a nova senha ao usuário.' })
  }

  static async setPlan(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const userId = str(req.params['userId'])
    const plan = normalizePlanCode(str(req.body['plan']))

    if (!(await planExists(plan))) return sendError(res, 400, 'Informe um plano válido.')

    // Concessão manual do admin: não expira por assinatura. Para planos pagos,
    // marca manualAccess; para free, limpa.
    const updated = await tb_users
      .findOneAndUpdate(
        { id: userId, ...tenantFilter(tenantId) },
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

  /** GET /users/:userId/devices — dispositivos do usuário (admin). */
  static async listDevices(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    if (!tenantId) return sendError(res, 401, 'Sessão inválida.')
    const userId = str(req.params['userId'])
    const target = await findTenantUser(tenantId, userId)
    if (!target) return sendError(res, 404, 'Usuário não encontrado.')

    const devices = await tb_devices
      .find({ userId: tenantId, userAccountId: userId })
      .sort({ lastSeenAt: -1, createdAt: -1 })
      .limit(200)
      .lean()
    return sendData(res, devices.map((d) => toDevice(d as unknown as Record<string, unknown>)))
  }

  /** PATCH /users/:userId/devices/:deviceId { status: 'authorized' | 'revoked' } (admin). */
  static async updateDevice(req: Request, res: Response): Promise<Response> {
    const tenantId = authUserId(req)
    const adminId = authSub(req)
    if (!tenantId || !adminId) return sendError(res, 401, 'Sessão inválida.')
    const userId = str(req.params['userId'])
    const deviceId = str(req.params['deviceId'])
    const status = str(req.body['status'])

    if (status !== 'authorized' && status !== 'revoked') {
      return sendError(res, 400, 'Status de dispositivo inválido.')
    }
    const target = await findTenantUser(tenantId, userId)
    if (!target) return sendError(res, 404, 'Usuário não encontrado.')

    const device = await tb_devices
      .findOne({ userId: tenantId, userAccountId: userId, deviceId })
      .lean()
    if (!device) return sendError(res, 404, 'Dispositivo não encontrado.')

    if (
      status === 'revoked' &&
      userId === adminId &&
      req.auth?.deviceId === deviceId
    ) {
      return sendError(res, 400, 'Você não pode bloquear o computador que está usando agora.')
    }

    const now = new Date()
    const patch: Record<string, unknown> =
      status === 'authorized'
        ? { status, authorizedAt: now, authorizedBy: adminId, revokedAt: null, revokedBy: null }
        : { status, revokedAt: now, revokedBy: adminId }

    const updated = await tb_devices
      .findOneAndUpdate({ id: device.id }, { $set: patch }, { new: true })
      .lean()
    return sendData(res, toDevice(updated as unknown as Record<string, unknown>))
  }
}
