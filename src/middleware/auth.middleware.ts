import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.ts'
import { sendError } from '../helpers/http.ts'
import { normalizeAccessType, type AccessType } from '../constants/access.ts'
import { normalizePlanCode } from '../constants/planAccess.ts'
import tb_users from '../domain/schemas/tb_users.ts'

export interface TokenPayload {
  sub: string
  type?: AccessType
  /** Compatibilidade com tokens emitidos antes da troca para `type`. */
  role?: AccessType
}

/**
 * Contexto de acesso resolvido no banco a cada requisição protegida.
 * Nada de confiar no token para status, plano ou nível.
 */
export interface RequestAuth {
  sub: string
  type: AccessType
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
    // Status, e-mail, plano e tipo vêm do banco: desativar a conta vale na hora,
    // mesmo com um token antigo ainda válido, e o acesso por plano é sempre atual.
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

    const type = normalizeAccessType(user.type ?? user.role)
    req.auth = {
      sub: user.id,
      type,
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
    req.auth = { sub: payload.sub, type: normalizeAccessType(payload.type ?? payload.role) }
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
