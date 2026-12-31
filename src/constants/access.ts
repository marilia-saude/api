/**
 * Matriz de acesso do MM Gestão Médica.
 *
 * status (tb_users.status): active | inactive | blocked
 *  - active: acesso liberado (dentro do papel).
 *  - inactive: conta desativada — authMiddleware recusa com 403 ACCOUNT_INACTIVE.
 *  - blocked: conta bloqueada — authMiddleware recusa com 403 ACCOUNT_BLOCKED.
 *
 * papel (tb_users.type): admin | user | assistent | medico
 *  - admin: acesso total do tenant, incluindo gestão de usuários, dispositivos e financeiro.
 *  - user: operador do secretariado — CRUD do domínio (sem excluir), sem financeiro e
 *    sem valores financeiros de médicos, sem gestão de usuários.
 *  - assistent: operacional restrito — leitura + criação/atualização operacional
 *    (cirurgias, autorizações, OPME, agenda), SEM excluir, SEM financeiro, SEM gestão.
 *  - medico: acesso individual apenas aos próprios processos (cirurgias onde é o
 *    médico responsável, pacientes e vínculos dessas cirurgias). Sem gestão, sem
 *    financeiro/relatórios/realizadas e sem exclusões.
 */

export type AccessType = 'user' | 'admin' | 'assistent' | 'medico'

export const ACCESS_TYPES: AccessType[] = ['user', 'admin', 'assistent', 'medico']

export function normalizeAccessType(value: unknown): AccessType {
  const raw = String(value ?? '').toLowerCase()
  if (raw === 'admin' || raw === 'assistent' || raw === 'medico') return raw
  return 'user'
}

/** Recursos exclusivos do administrador (financeiro, gestão de usuários e dispositivos). */
export const RESTRICTED_RESOURCES = ['financeiro', 'users', 'devices', 'relatorios'] as const

export function canAccessResource(type: AccessType, resource: string): boolean {
  if (type === 'admin') return true
  if ((RESTRICTED_RESOURCES as readonly string[]).includes(resource)) return false
  return true
}

/** Exclusão de registros é exclusiva do administrador. */
export function canDelete(type: AccessType): boolean {
  return type === 'admin'
}
