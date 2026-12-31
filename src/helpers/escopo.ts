import type { Request } from 'express'
import { authMedicoId, authUserId } from './http.ts'

/** true quando o usuário logado é do tipo `medico` (acesso só aos próprios processos). */
export function ehMedico(req: Request): boolean {
  return authMedicoId(req) !== null
}

/**
 * Filtro Mongo adicional de escopo do médico.
 * Para admin/user/assistent devolve {} (enxergam todo o tenant).
 */
export function filtroEscopoMedico(req: Request): Record<string, unknown> {
  const medicoId = authMedicoId(req)
  return medicoId === null ? {} : { medicoId }
}

/**
 * Ids das cirurgias visíveis ao usuário (para filtrar tabelas filhas:
 * autorizações, OPME, agenda, evoluções, arquivos...).
 * Devolve null quando o usuário enxerga todo o tenant (sem filtro extra).
 */
export async function cirurgiasDoEscopo(
  req: Request,
  tbCirurgias: { find: (filter: Record<string, unknown>) => { distinct: (field: string) => Promise<unknown[]> } },
): Promise<string[] | null> {
  const medicoId = authMedicoId(req)
  if (medicoId === null) return null
  const tenantId = authUserId(req)
  if (!tenantId) return []
  const ids = await tbCirurgias.find({ userId: tenantId, medicoId }).distinct('id')
  return ids.map((id) => String(id))
}

/** Ids dos pacientes visíveis ao médico (próprios + vinculados às suas cirurgias). */
export async function pacientesDoMedico(
  req: Request,
  tbCirurgias: { find: (filter: Record<string, unknown>) => { distinct: (field: string) => Promise<unknown[]> } },
): Promise<string[] | null> {
  const medicoId = authMedicoId(req)
  if (medicoId === null) return null
  const tenantId = authUserId(req)
  if (!tenantId) return []
  const ids = await tbCirurgias.find({ userId: tenantId, medicoId }).distinct('pacienteId')
  return ids.map((id) => String(id))
}
