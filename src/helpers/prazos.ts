/**
 * Prazos de solicitação em dias úteis (segunda a sexta, sem feriados).
 * Datas trafegam e são gravadas como dia civil em UTC (00:00:00Z) para evitar
 * deslocamento de fuso na exibição (YYYY-MM-DD).
 */

const DIA_MS = 86_400_000

/** Converte "YYYY-MM-DD" (ou ISO) em dia civil UTC. */
export function parseDateOnly(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const raw = value.trim()
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : raw
  const parsed = new Date(datePart.length === 10 ? `${datePart}T00:00:00.000Z` : raw)
  if (Number.isNaN(parsed.getTime())) return null
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()))
}

/** Data de hoje no fuso do escritório (Brasil), como dia civil UTC. */
export function todayDateOnly(now: Date = new Date()): Date {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  return parseDateOnly(formatted) as Date
}

/** Soma N dias úteis (seg–sex). Sexta + 1 = segunda; sábado/domingo não contam. */
export function addBusinessDays(date: Date, days: number): Date {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  let added = 0
  while (added < days) {
    result.setUTCDate(result.getUTCDate() + 1)
    const dow = result.getUTCDay()
    if (dow !== 0 && dow !== 6) added += 1
  }
  return result
}

/** Formata dia civil como YYYY-MM-DD. */
export function isoDateOnly(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const date = typeof value === 'string' ? parseDateOnly(value) : parseDateOnly(value.toISOString())
  return date ? date.toISOString().slice(0, 10) : null
}

export function diffDays(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / DIA_MS)
}

export const PRAZO_HOSPITAL_DIAS_UTEIS = 7
export const PRAZO_CONVENIO_DIAS_UTEIS = 21

const FINALIZADAS_HOSPITAL = ['autorizada', 'negada', 'cancelada', 'realizada', 'faturada']
const FINALIZADAS_CONVENIO = ['negada', 'cancelada', 'realizada', 'faturada']

export interface PrazosInfo {
  atrasoHospital: boolean
  atrasoConvenio: boolean
  diasAtrasoHospital: number
  diasAtrasoConvenio: number
}

/**
 * Calcula atrasos: vencimento anterior a hoje e solicitação ainda não finalizada.
 * Rascunhos e solicitações canceladas não contam como atraso.
 */
export function calcularAtrasos(
  row: {
    solicitacao?: string | null
    status?: string | null
    rascunho?: boolean | null
    vencimentoHospital?: Date | string | null
    vencimentoConvenio?: Date | string | null
  },
  today: Date = todayDateOnly(),
): PrazosInfo {
  const vazio: PrazosInfo = {
    atrasoHospital: false,
    atrasoConvenio: false,
    diasAtrasoHospital: 0,
    diasAtrasoConvenio: 0,
  }
  if (row.rascunho || row.status === 'cancelada') return vazio
  const solicitacao = String(row.solicitacao ?? 'pendente')
  if (solicitacao === 'cancelada') return vazio

  const vh = row.vencimentoHospital ? parseDateOnly(
    row.vencimentoHospital instanceof Date ? row.vencimentoHospital.toISOString() : row.vencimentoHospital,
  ) : null
  const vc = row.vencimentoConvenio ? parseDateOnly(
    row.vencimentoConvenio instanceof Date ? row.vencimentoConvenio.toISOString() : row.vencimentoConvenio,
  ) : null

  if (vh && !FINALIZADAS_HOSPITAL.includes(solicitacao) && vh.getTime() < today.getTime()) {
    vazio.atrasoHospital = true
    vazio.diasAtrasoHospital = diffDays(vh, today)
  }
  if (vc && !FINALIZADAS_CONVENIO.includes(solicitacao) && vc.getTime() < today.getTime()) {
    vazio.atrasoConvenio = true
    vazio.diasAtrasoConvenio = diffDays(vc, today)
  }
  return vazio
}

/** Campos computados de prazo para anexar às respostas da API. */
export function prazosParaResposta<T extends Record<string, unknown>>(row: T, today?: Date): T & PrazosInfo & {
  dataEntrada: string | null
  vencimentoHospital: string | null
  vencimentoConvenio: string | null
} {
  const info = calcularAtrasos(row as {
    solicitacao?: string | null
    status?: string | null
    rascunho?: boolean | null
    vencimentoHospital?: Date | string | null
    vencimentoConvenio?: Date | string | null
  }, today)
  return {
    ...row,
    dataEntrada: isoDateOnly(row['dataEntrada'] as Date | string | null | undefined),
    vencimentoHospital: isoDateOnly(row['vencimentoHospital'] as Date | string | null | undefined),
    vencimentoConvenio: isoDateOnly(row['vencimentoConvenio'] as Date | string | null | undefined),
    ...info,
  }
}
