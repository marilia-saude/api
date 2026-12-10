import bcrypt from 'bcrypt'
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { env, isProduction } from '../../config/env.ts'
import tb_users from '../../domain/schemas/tb_users.ts'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import {
  isEmailConfigured,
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
  emailVerified?: boolean
  emailVerificationTokenHash?: string | null
  emailVerificationExpires?: Date | null
  plan?: string
  resetTokenHash: string | null
  resetTokenExpires: Date | null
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
  }
}

function signToken(user: UserRecord): string {
  const options = { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions
  return jwt.sign({ sub: user.id, type: user.type ?? user.role ?? 'user' }, env.JWT_KEY, options)
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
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

export interface RegisterResult {
  user: PublicUser
  message: string
  /** true quando o provedor de e-mail aceitou o envio. */
  verificationSent: boolean
  /** Só em desenvolvimento, para testar o fluxo sem provedor configurado. */
  verificationUrl: string | null
}

const VERIFICATION_TTL_MS = 30 * 60 * 1000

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

  static async verifyEmail(token: string): Promise<AuthResult> {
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

    const confirmed: UserRecord = { ...user, emailVerified: true, status: 'active' }
    return { token: signToken(confirmed), user: toPublicUser(confirmed) }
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

  static async login(input: { email: string; password: string }): Promise<AuthResult> {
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

    return { token: signToken(user), user: toPublicUser(user) }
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
