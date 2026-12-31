import bcrypt from 'bcrypt'
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { env, isProduction } from '../../config/env.ts'
import tb_users from '../../domain/schemas/tb_users.ts'
import tb_devices, { type DeviceStatus, type IDevice } from '../../domain/schemas/tb_devices.ts'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import {
  isEmailConfigured,
  send2faEmail,
  sendEmailVerificationEmail,
  sendPasswordResetEmail,
} from '../../helpers/email.ts'
import { normalizePlanCode } from '../../constants/planAccess.ts'
import { normalizeAccessType, type AccessType } from '../../constants/access.ts'
import { isAdminEmail } from '../users/adminEmails.ts'

export interface PublicUser {
  id: string
  name: string
  email: string
  type: AccessType
  /** Espelho legado para clientes antigos. */
  role: AccessType
  plan: string
  emailVerified: boolean
  status: 'active' | 'inactive' | 'blocked'
  /** Vínculo do usuário do tipo `medico`. */
  medicoId: string | null
}

/** Erro de acesso com código estável para o front decidir o que mostrar. */
export class AccessError extends Error {
  status: number
  code: string
  details: Record<string, unknown>

  constructor(status: number, message: string, code: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'AccessError'
    this.status = status
    this.code = code
    this.details = details
  }
}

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
  emailVerificationTokenHash?: string | null
  emailVerificationExpires?: Date | null
  plan?: string
  resetTokenHash: string | null
  resetTokenExpires: Date | null
  twoFactorEnabled?: boolean
  twoFactorCodeHash?: string | null
  twoFactorExpiresAt?: Date | null
  twoFactorAttempts?: number
}

export interface DeviceInput {
  deviceId?: string | undefined
  deviceName?: string | undefined
  userAgent?: string | undefined
}

const DEFAULT_CATEGORIES: Array<{
  name: string
  kind: 'income' | 'expense'
  bucket: 'needs' | 'wants' | 'savings'
  color: string
}> = [
  { name: 'Salário', kind: 'income', bucket: 'needs', color: '#0e7c66' },
  { name: 'Freelance', kind: 'income', bucket: 'needs', color: '#12a183' },
  { name: 'Investimentos', kind: 'income', bucket: 'savings', color: '#45c0a3' },
  { name: 'Moradia', kind: 'expense', bucket: 'needs', color: '#0e7c66' },
  { name: 'Alimentação', kind: 'expense', bucket: 'needs', color: '#f59e0b' },
  { name: 'Transporte', kind: 'expense', bucket: 'needs', color: '#3b82f6' },
  { name: 'Saúde', kind: 'expense', bucket: 'needs', color: '#10b981' },
  { name: 'Educação', kind: 'expense', bucket: 'needs', color: '#8b5cf6' },
  { name: 'Contas fixas', kind: 'expense', bucket: 'needs', color: '#64748b' },
  { name: 'Lazer', kind: 'expense', bucket: 'wants', color: '#ec4899' },
  { name: 'Compras', kind: 'expense', bucket: 'wants', color: '#f97316' },
  { name: 'Reserva e investimentos', kind: 'expense', bucket: 'savings', color: '#14b8a6' },
  { name: 'Outros', kind: 'expense', bucket: 'wants', color: '#94a3b8' },
]

export function toPublicUser(user: {
  id: string
  name: string
  email: string
  type?: AccessType
  role?: AccessType
  medicoId?: string | null
  plan?: string
  emailVerified?: boolean
  status?: 'active' | 'inactive' | 'blocked'
}): PublicUser {
  const type = normalizeAccessType(user.type ?? user.role)
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    type,
    role: type,
    plan: normalizePlanCode(user.plan),
    emailVerified: user.emailVerified !== false,
    status: user.status === 'blocked' ? 'blocked' : user.status === 'inactive' ? 'inactive' : 'active',
    medicoId: type === 'medico' ? (user.medicoId ?? null) : null,
  }
}

export function tenantOf(user: { id: string; ownerUserId?: string | null }): string {
  return user.ownerUserId || user.id
}

function signToken(user: { id: string; type?: AccessType; role?: AccessType }, deviceId: string): string {
  const options = { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions
  return jwt.sign(
    { sub: user.id, type: user.type ?? user.role ?? 'user', did: deviceId },
    env.JWT_KEY,
    options,
  )
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function hashTwoFactorCode(userId: string, code: string): string {
  return hashToken(`${userId}:${code}`)
}

/** Cria/atualiza o dispositivo e decide se a sessão pode ser emitida. */
async function authorizeDevice(user: UserRecord, input: DeviceInput): Promise<IDevice> {
  const type = normalizeAccessType(user.type ?? user.role)
  const tenant = tenantOf(user as { id: string; ownerUserId?: string | null })
  const provided = (input.deviceId ?? '').trim()
  const deviceId = provided || crypto.randomUUID()
  const name = (input.deviceName ?? '').trim().slice(0, 120) || 'Computador'
  const userAgent = (input.userAgent ?? '').trim().slice(0, 400) || null
  const now = new Date()

  const existing = await tb_devices.findOne({ userAccountId: user.id, deviceId }).lean()

  if (!existing) {
    // O administrador nunca fica travado: o primeiro acesso em uma máquina nova
    // autoautoriza o dispositivo para que ele libere os demais usuários.
    const autoAuthorized = type === 'admin'
    const created = await tb_devices.create({
      userId: tenant,
      userAccountId: user.id,
      deviceId,
      name,
      userAgent,
      status: autoAuthorized ? 'authorized' : 'pending',
      lastSeenAt: now,
      authorizedAt: autoAuthorized ? now : null,
      authorizedBy: autoAuthorized ? user.id : null,
    })
    return created.toObject() as unknown as IDevice
  }

  // Dispositivo já registrado (inclusive revogado pelo administrador) mantém o
  // status atual: só o primeiro acesso do admin é autoautorizado (bootstrap).
  const updated = await tb_devices
    .findOneAndUpdate({ id: existing.id }, { $set: { lastSeenAt: now, name, userAgent } }, { new: true })
    .lean()
  return updated as unknown as IDevice
}

function issueSession(user: UserRecord, device: IDevice): AuthResult {
  const tenant = tenantOf(user as { id: string; ownerUserId?: string | null })
  if (device.userId !== tenant) {
    throw new AccessError(403, 'Dispositivo inválido para esta conta.', 'DEVICE_INVALID')
  }
  if (device.status !== 'authorized') {
    if (device.status === 'revoked') {
      throw new AccessError(
        403,
        'Este computador foi bloqueado pelo administrador. Fale com o administrador para liberar novamente.',
        'DEVICE_REVOKED',
        { deviceId: device.deviceId },
      )
    }
    throw new AccessError(
      403,
      'Este computador ainda não foi autorizado pelo administrador. Assim que for liberado, entre novamente.',
      'DEVICE_PENDING',
      { deviceId: device.deviceId },
    )
  }
  return { token: signToken(user, device.deviceId), user: toPublicUser(user) }
}

export async function seedDefaultCategories(userId: string): Promise<void> {
  await tb_categories.insertMany(
    DEFAULT_CATEGORIES.map((category) => ({
      userId,
      name: category.name,
      kind: category.kind,
      bucket: category.bucket,
      color: category.color,
      isDefault: true,
    })),
  )
}

export interface AuthResult {
  token: string
  user: PublicUser
}

export interface TwoFactorChallenge {
  requires2fa: true
  email: string
  message: string
  /** Somente em desenvolvimento, sem provedor de e-mail configurado. */
  devCode?: string
}

export interface RegisterResult {
  user: PublicUser
  message: string
  /** true quando o provedor de e-mail aceitou o envio. */
  verificationSent: boolean
  /** Só em desenvolvimento, para testar o fluxo sem provedor configurado. */
  verificationUrl: string | null
}

const VERIFICATION_TTL_MS = 30 * 60 * 1000
const TWO_FACTOR_TTL_MS = 10 * 60 * 1000
const TWO_FACTOR_MAX_ATTEMPTS = 5

function buildVerificationUrl(token: string): string {
  return `${env.APP_URL.replace(/\/$/, '')}/validate?token=${token}`
}

/**
 * Remove códigos de confirmação vencidos. O código vale 30 minutos e deixa de
 * existir no banco; um novo só é emitido quando o usuário pede o reenvio.
 */
export async function clearExpiredEmailVerificationTokens(): Promise<number> {
  const result = await tb_users.updateMany(
    { emailVerificationExpires: { $lte: new Date() } },
    { $set: { emailVerificationTokenHash: null, emailVerificationExpires: null } },
  )
  return result.modifiedCount
}

export default class AuthService {
  static async register(input: { name: string; email: string; password: string }): Promise<RegisterResult> {
    const email = input.email.toLowerCase().trim()
    const existing = await tb_users.findOne({ email }).lean()
    if (existing) throw new Error('Já existe uma conta com este e-mail.')

    // Sem provedor de e-mail em produção, a conta ficaria sem como ser ativada.
    // Melhor avisar antes de criar do que deixar o usuário preso.
    if (isProduction && !isEmailConfigured()) {
      throw new Error('O envio de e-mails está indisponível no momento. Tente novamente em alguns instantes.')
    }

    const passwordHash = await bcrypt.hash(input.password, 10)
    const verificationToken = crypto.randomBytes(32).toString('hex')
    const verificationExpires = new Date(Date.now() + VERIFICATION_TTL_MS)

    await clearExpiredEmailVerificationTokens()

    // Cadastro público nunca cria administrador: a promoção é feita somente
    // pela lista ADMIN_EMAILS ou pelo painel de gestão.
    const created = await tb_users.create({
      name: input.name.trim(),
      email,
      passwordHash,
      type: isAdminEmail(email) ? 'admin' : 'user',
      plan: isAdminEmail(email) ? 'pro' : 'free',
      status: 'inactive',
      emailVerified: false,
      twoFactorEnabled: true,
      emailVerificationTokenHash: hashToken(verificationToken),
      emailVerificationExpires: verificationExpires,
      ...(isAdminEmail(email) ? { manualAccess: true, planSource: 'admin' as const, planUpdatedAt: new Date() } : {}),
    })

    const user = created.toObject() as unknown as UserRecord
    await seedDefaultCategories(user.id)

    const verificationUrl = buildVerificationUrl(verificationToken)
    let verificationSent = false
    try {
      const result = await sendEmailVerificationEmail(user.email, user.name, verificationUrl)
      verificationSent = result.delivered
    } catch (error) {
      console.error('[cadastro] falha ao enviar confirmação de e-mail:', error)
    }

    return {
      user: toPublicUser(user),
      message: verificationSent
        ? 'Conta criada. Enviamos um link de confirmação para o seu e-mail.'
        : 'Conta criada. Use o botão de reenviar para receber o link de confirmação.',
      verificationSent,
      verificationUrl: verificationSent || isProduction ? null : verificationUrl,
    }
  }

  /**
   * Confirma o e-mail. A sessão não é emitida aqui: o usuário entra com
   * e-mail/senha e conclui a verificação em duas etapas no dispositivo.
   */
  static async verifyEmail(token: string): Promise<{ verified: true; message: string }> {
    const tokenHash = hashToken(token)
    const found = await tb_users
      .findOne({
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpires: { $gt: new Date() },
      })
      .lean()

    if (!found) {
      // Se o código existia mas venceu, apaga o registro na hora.
      await tb_users.updateOne(
        { emailVerificationTokenHash: tokenHash },
        { $set: { emailVerificationTokenHash: null, emailVerificationExpires: null } },
      )
      throw new Error('Link de confirmação inválido ou expirado. Peça um novo e-mail.')
    }

    const user = found as unknown as UserRecord
    if (user.status === 'blocked') {
      throw new AccessError(403, 'Conta bloqueada. Fale com o suporte.', 'ACCOUNT_BLOCKED')
    }

    await tb_users.updateOne(
      { id: user.id },
      {
        $set: { emailVerified: true, status: 'active', emailVerificationTokenHash: null, emailVerificationExpires: null },
      },
    )

    return {
      verified: true,
      message: 'E-mail confirmado! Entre com seu e-mail e senha para acessar.',
    }
  }

  static async resendVerification(
    emailInput: string,
  ): Promise<{ sent: boolean; verificationUrl: string | null }> {
    const email = emailInput.toLowerCase().trim()
    const found = await tb_users.findOne({ email }).lean()

    // Resposta genérica: não revela se o e-mail existe nem se já foi confirmado.
    // Só não reenvia para conta bloqueada ou já confirmada.
    if (!found || found.emailVerified === true || found.status === 'blocked') {
      return { sent: false, verificationUrl: null }
    }

    await clearExpiredEmailVerificationTokens()

    const user = found as unknown as UserRecord
    const verificationToken = crypto.randomBytes(32).toString('hex')
    const verificationExpires = new Date(Date.now() + VERIFICATION_TTL_MS)

    await tb_users.updateOne(
      { id: user.id },
      {
        $set: {
          emailVerificationTokenHash: hashToken(verificationToken),
          emailVerificationExpires: verificationExpires,
        },
      },
    )

    const verificationUrl = buildVerificationUrl(verificationToken)
    let delivered = false
    try {
      const result = await sendEmailVerificationEmail(user.email, user.name, verificationUrl)
      delivered = result.delivered
    } catch (error) {
      console.error('[confirmação] falha ao reenviar e-mail:', error)
    }

    return { sent: delivered, verificationUrl: delivered || isProduction ? null : verificationUrl }
  }

  /**
   * Etapa 1 do login: valida e-mail/senha e envia o código de 6 dígitos.
   * Nenhum token é emitido antes da etapa 2 (código) e da autorização do dispositivo.
   */
  static async login(input: {
    email: string
    password: string
    deviceId?: string
    deviceName?: string
    userAgent?: string
  }): Promise<AuthResult | TwoFactorChallenge> {
    const email = input.email.toLowerCase().trim()
    const found = await tb_users.findOne({ email }).lean()
    if (!found) throw new Error('E-mail ou senha incorretos.')

    const user = found as unknown as UserRecord
    const matches = await bcrypt.compare(input.password, user.passwordHash)
    if (!matches) throw new Error('E-mail ou senha incorretos.')
    if (user.status === 'blocked') {
      throw new AccessError(403, 'Conta bloqueada. Fale com o suporte.', 'ACCOUNT_BLOCKED')
    }
    if (user.emailVerified === false) {
      throw new AccessError(
        403,
        'Confirme seu e-mail para entrar.',
        'EMAIL_NOT_VERIFIED',
        { email: user.email },
      )
    }
    if (user.status === 'inactive') {
      throw new AccessError(403, 'Sua conta está inativa. Fale com o suporte.', 'ACCOUNT_INACTIVE')
    }

    // Garante a promoção imediata de e-mails administrativos mesmo em processo
    // serverless já aquecido (a migração pode ter rodado antes da conta existir).
    if (isAdminEmail(user.email) && user.type !== 'admin') {
      const currentPlan = normalizePlanCode(user.plan)
      const promotedPlan = currentPlan === 'free' ? 'pro' : currentPlan
      const patch: Record<string, unknown> = { type: 'admin' }
      if (user.emailVerified !== true) patch['emailVerified'] = true
      if (promotedPlan !== currentPlan) {
        patch['plan'] = 'pro'
        patch['manualAccess'] = true
        patch['planSource'] = 'admin'
        patch['planUpdatedAt'] = new Date()
      }
      await tb_users.collection.updateOne({ id: user.id }, { $set: patch })
      user.type = 'admin'
      user.plan = promotedPlan
    }

    const deviceInput: DeviceInput = {
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      userAgent: input.userAgent,
    }

    // Contas com a verificação em duas etapas desligada vão direto para a
    // verificação do dispositivo (mantém compatibilidade com contas antigas).
    if (user.twoFactorEnabled === false) {
      const device = await authorizeDevice(user, deviceInput)
      return issueSession(user, device)
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
    await tb_users.updateOne(
      { id: user.id },
      {
        $set: {
          twoFactorCodeHash: hashTwoFactorCode(user.id, code),
          twoFactorExpiresAt: new Date(Date.now() + TWO_FACTOR_TTL_MS),
          twoFactorAttempts: 0,
        },
      },
    )

    let delivered = false
    try {
      const result = await send2faEmail(user.email, user.name, code)
      delivered = result.delivered
    } catch (error) {
      console.error('[2FA] falha ao enviar código:', error)
      throw new Error('Não foi possível enviar o código de verificação agora. Tente novamente em instantes.')
    }

    return {
      requires2fa: true,
      email: user.email,
      message: delivered
        ? 'Enviamos um código de 6 dígitos para o seu e-mail.'
        : 'Enviamos um código de 6 dígitos para o seu e-mail.',
      ...(delivered || isProduction ? {} : { devCode: code }),
    }
  }

  /** Etapa 2 do login: confere o código, verifica o dispositivo e emite o token. */
  static async login2fa(input: {
    email: string
    code: string
    deviceId?: string
    deviceName?: string
    userAgent?: string
  }): Promise<AuthResult> {
    const email = input.email.toLowerCase().trim()
    const code = input.code.replace(/\D/g, '')
    if (code.length !== 6) throw new Error('Informe o código de 6 dígitos enviado por e-mail.')

    // Resposta idêntica para e-mail inexistente, código inexistente/expirado/errado
    // ou bloqueado: não revela se a conta existe nem o status antes do código válido.
    const invalidCode = () =>
      new AccessError(
        400,
        'Código inválido ou expirado. Volte e solicite um novo código.',
        'TWO_FACTOR_INVALID',
      )

    const found = await tb_users.findOne({ email }).lean()
    if (!found) throw invalidCode()

    const user = found as unknown as UserRecord
    const storedHash = user.twoFactorCodeHash ?? null
    const expiresAt = user.twoFactorExpiresAt ? new Date(user.twoFactorExpiresAt) : null
    if (!storedHash || !expiresAt || expiresAt.getTime() <= Date.now()) {
      if (storedHash || expiresAt) {
        await tb_users.updateOne(
          { id: user.id },
          { $set: { twoFactorCodeHash: null, twoFactorExpiresAt: null, twoFactorAttempts: 0 } },
        )
      }
      throw invalidCode()
    }

    if ((user.twoFactorAttempts ?? 0) >= TWO_FACTOR_MAX_ATTEMPTS) {
      await tb_users.updateOne(
        { id: user.id },
        { $set: { twoFactorCodeHash: null, twoFactorExpiresAt: null, twoFactorAttempts: 0 } },
      )
      throw invalidCode()
    }

    const expected = Buffer.from(storedHash, 'hex')
    const received = Buffer.from(hashTwoFactorCode(user.id, code), 'hex')
    const ok = expected.length === received.length && crypto.timingSafeEqual(expected, received)
    if (!ok) {
      // Incremento atômico condicional: não passa do limite nem em chamadas concorrentes.
      const bumped = await tb_users
        .findOneAndUpdate(
          { id: user.id, twoFactorCodeHash: storedHash, twoFactorAttempts: { $lt: TWO_FACTOR_MAX_ATTEMPTS } },
          { $inc: { twoFactorAttempts: 1 } },
          { returnDocument: 'after' },
        )
        .lean()
      if (bumped && (bumped.twoFactorAttempts ?? 0) >= TWO_FACTOR_MAX_ATTEMPTS) {
        await tb_users.updateOne(
          { id: user.id },
          { $set: { twoFactorCodeHash: null, twoFactorExpiresAt: null, twoFactorAttempts: 0 } },
        )
      }
      throw invalidCode()
    }

    // Consome o código atomicamente (uso único mesmo com requisições simultâneas).
    const consumed = await tb_users
      .findOneAndUpdate(
        {
          id: user.id,
          twoFactorCodeHash: storedHash,
          twoFactorExpiresAt: { $gt: new Date() },
        },
        { $set: { twoFactorCodeHash: null, twoFactorExpiresAt: null, twoFactorAttempts: 0 } },
        { returnDocument: 'after' },
      )
      .lean()
    if (!consumed) throw invalidCode()

    // Status/verificação só são revelados depois de um código válido.
    if (consumed.status === 'blocked') {
      throw new AccessError(403, 'Conta bloqueada. Fale com o suporte.', 'ACCOUNT_BLOCKED')
    }
    if (consumed.status === 'inactive') {
      throw new AccessError(403, 'Sua conta está inativa. Fale com o suporte.', 'ACCOUNT_INACTIVE')
    }
    if (consumed.emailVerified === false) {
      throw new AccessError(403, 'Confirme seu e-mail para entrar.', 'EMAIL_NOT_VERIFIED', { email: consumed.email })
    }

    const device = await authorizeDevice(user, {
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      userAgent: input.userAgent,
    })
    return issueSession(user, device)
  }

  static async forgotPassword(emailInput: string): Promise<{ resetUrl: string | null }> {
    const email = emailInput.toLowerCase().trim()
    const found = await tb_users.findOne({ email }).lean()
    if (!found) return { resetUrl: null }

    const user = found as unknown as UserRecord
    const token = crypto.randomBytes(32).toString('hex')
    const expires = new Date(Date.now() + 60 * 60 * 1000)

    await tb_users.updateOne(
      { id: user.id },
      { $set: { resetTokenHash: hashToken(token), resetTokenExpires: expires } },
    )

    const resetUrl = `${env.APP_URL.replace(/\/$/, '')}/redefinir-senha?token=${token}`
    const { delivered } = await sendPasswordResetEmail(user.email, user.name, resetUrl)

    return { resetUrl: delivered ? null : resetUrl }
  }

  static async resetPassword(token: string, password: string): Promise<void> {
    const found = await tb_users
      .findOne({
        resetTokenHash: hashToken(token),
        resetTokenExpires: { $gt: new Date() },
      })
      .lean()

    if (!found) throw new Error('Link de redefinição inválido ou expirado.')

    const user = found as unknown as UserRecord
    const passwordHash = await bcrypt.hash(password, 10)

    await tb_users.updateOne(
      { id: user.id },
      { $set: { passwordHash, resetTokenHash: null, resetTokenExpires: null } },
    )
  }
}

export type { DeviceStatus }
