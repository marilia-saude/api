import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.ts'
import { sendError } from '../helpers/http.ts'
import { normalizeAccessType, type AccessType } from '../constants/access.ts'
import { normalizePlanCode } from '../constants/planAccess.ts'
import tb_users from '../domain/schemas/tb_users.ts'
import tb_devices from '../domain/schemas/tb_devices.ts'
import tb_medicos from '../domain/schemas/tb_medicos.ts'

export interface TokenPayload {
  sub: string
  type?: AccessType
  /** Dispositivo (tb_devices.deviceId) que originou o token. */
  did?: string
  /** Compatibilidade com tokens emitidos antes da troca para `type`. */
  role?: AccessType
}

/**
 * Contexto de acesso resolvido no banco a cada requisição protegida.
 * Nada de confiar no token para status, plano, papel ou vínculo.
 */
export interface RequestAuth {
  /** Conta autenticada. */
  sub: string
  /** Tenant (dono dos dados): ownerUserId nos subordinados, o próprio id no admin. */
  tenantId: string
  type: AccessType
  /** Vínculo com tb_medicos quando o papel é `medico`. */
  medicoId: string | null
  /** Dispositivo autorizado que originou a sessão. */
  deviceId: string | null
  plan?: string
  status?: 'active' | 'inactive' | 'blocked'
  emailVerified?: boolean
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuth
    }
  }
}

function readToken(req: Request): string | null {
  const header = req.headers['authorization']
  return header?.startsWith('Bearer ') ? header.slice(7) : null
}

export function tenantOf(user: { id: string; ownerUserId?: string | null }): string {
  return user.ownerUserId || user.id
}

export async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = readToken(req)
  if (!token) {
    sendError(res, 401, 'Token não informado.')
    return
  }

  let payload: TokenPayload
  try {
    payload = jwt.verify(token, env.JWT_KEY) as TokenPayload
  } catch {
    sendError(res, 401, 'Sessão inválida ou expirada.')
    return
  }

  try {
    // Status, e-mail, plano, papel e vínculo vêm do banco: desativar a conta vale
    // na hora, mesmo com um token antigo ainda válido.
    const user = await tb_users.findOne({ id: payload.sub }).lean()
    if (!user) {
      sendError(res, 401, 'Sessão inválida ou expirada.')
      return
    }
    if (user.status === 'blocked') {
      sendError(res, 403, 'Conta bloqueada. Fale com o suporte.', { code: 'ACCOUNT_BLOCKED' })
      return
    }
    if (user.emailVerified === false) {
      sendError(res, 403, 'Confirme seu e-mail para acessar.', { code: 'EMAIL_NOT_VERIFIED', email: user.email })
      return
    }
    if (user.status === 'inactive') {
      sendError(res, 403, 'Sua conta está inativa. Fale com o suporte.', { code: 'ACCOUNT_INACTIVE' })
      return
    }

    // Somente dispositivos autorizados pelo administrador. Tokens sem o claim `did`
    // (emitidos antes da verificação em duas etapas) exigem novo login.
    const deviceId = typeof payload.did === 'string' ? payload.did.trim() : ''
    if (!deviceId) {
      sendError(res, 401, 'Sua sessão expirou. Entre novamente.', { code: 'SESSION_DEVICE_REQUIRED' })
      return
    }
    const device = await tb_devices
      .findOne({ userAccountId: user.id, deviceId })
      .select({ status: 1 })
      .lean()
    if (!device || device.status !== 'authorized') {
      const revoked = device?.status === 'revoked'
      sendError(
        res,
        401,
        revoked
          ? 'Este computador foi bloqueado. Fale com o administrador ou entre novamente.'
          : 'Este computador não está autorizado. Entre novamente ou fale com o administrador.',
        { code: revoked ? 'DEVICE_REVOKED' : 'DEVICE_NOT_AUTHORIZED' },
      )
      return
    }

    const type = normalizeAccessType(user.type ?? user.role)
    let medicoId: string | null = null
    if (type === 'medico') {
      const linked = typeof user.medicoId === 'string' ? user.medicoId.trim() : ''
      if (!linked) {
        sendError(res, 403, 'Seu usuário ainda não está vinculado a um médico. Fale com o administrador.', {
          code: 'MEDICO_NAO_VINCULADO',
        } as Record<string, unknown>)
        return
      }
      const medico = await tb_medicos.findOne({ id: linked, userId: tenantOf(user) }).select({ ativo: 1 }).lean()
      if (!medico) {
        sendError(res, 403, 'Seu usuário ainda não está vinculado a um médico. Fale com o administrador.', {
          code: 'MEDICO_NAO_VINCULADO',
        } as Record<string, unknown>)
        return
      }
      if (medico.ativo === false) {
        sendError(res, 403, 'Seu cadastro de médico está inativo. Fale com o administrador.', {
          code: 'MEDICO_INATIVO',
        } as Record<string, unknown>)
        return
      }
      medicoId = linked
    }

    req.auth = {
      sub: user.id,
      tenantId: tenantOf(user),
      type,
      medicoId,
      deviceId,
      plan: normalizePlanCode(user.plan),
      status: 'active',
      emailVerified: true,
    }
    next()
  } catch (error) {
    next(error)
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = readToken(req)
  if (!token) {
    next()
    return
  }

  try {
    const payload = jwt.verify(token, env.JWT_KEY) as TokenPayload
    req.auth = {
      sub: payload.sub,
      tenantId: payload.sub,
      type: normalizeAccessType(payload.type ?? payload.role),
      medicoId: null,
      deviceId: typeof payload.did === 'string' ? payload.did : null,
    }
  } catch {
    // Token inválido é tratado como visitante; rotas protegidas usam authMiddleware.
  }
  next()
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.auth?.type !== 'admin') {
    sendError(res, 403, 'Acesso restrito a administradores.')
    return
  }
  next()
}

/**
 * Exige um dos papéis informados. status (active/inactive/blocked) já foi
 * resolvido no authMiddleware — aqui vale só o papel.
 */
export function requireRole(...roles: AccessType[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth || !roles.includes(req.auth.type)) {
      sendError(res, 403, 'Seu perfil não tem permissão para esta ação.')
      return
    }
    next()
  }
}
