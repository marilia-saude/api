/**
 * Matriz de acesso do MM Gestão Médica.
 *
 * status (tb_users.status): active | inactive | blocked
 *  - active: acesso liberado (dentro do papel).
 *  - inactive: conta desativada — authMiddleware recusa com 403 ACCOUNT_INACTIVE.
 *  - blocked: conta bloqueada — authMiddleware recusa com 403 ACCOUNT_BLOCKED.
 *
 * papel (tb_users.type): admin | user | assistent
 *  - admin: acesso total, incluindo gestão de usuários e financeiro.
 *  - user: operador do secretariado — CRUD do domínio + financeiro, sem gestão de usuários.
 *  - assistent: operacional restrito — leitura + criação/atualização operacional
 *    (cirurgias, autorizações, OPME, agenda), SEM excluir, SEM financeiro, SEM gestão.
 */

export type AccessType = 'user' | 'admin' | 'assistent'

export const ACCESS_TYPES: AccessType[] = ['user', 'admin', 'assistent']

export function normalizeAccessType(value: unknown): AccessType {
  return value === 'admin' || value === 'assistent' ? value : 'user'
}

/** Recursos que exigem admin ou user (assistent não entra). */
export const RESTRICTED_RESOURCES = ['financeiro', 'users'] as const

export function canAccessResource(type: AccessType, resource: string): boolean {
  if (type === 'admin') return true
  if ((RESTRICTED_RESOURCES as readonly string[]).includes(resource)) return type === 'user'
  return true
}

/** assistent não exclui nada. */
export function canDelete(type: AccessType): boolean {
  return type === 'admin' || type === 'user'
}
