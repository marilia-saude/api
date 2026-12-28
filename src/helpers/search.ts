/** Normaliza texto para busca: remove acentos, caixa e espaços extras. */
export function normalizeText(value: string | null | undefined): string {
  if (!value) return ''
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Mantém apenas dígitos (CPF, CRM, telefone, carteirinha). */
export function onlyDigits(value: string | null | undefined): string {
  if (!value) return ''
  return value.replace(/\D+/g, '')
}

/**
 * Confere se o termo aparece em algum dos campos, comparando texto normalizado
 * e também apenas dígitos (para CPF/CRM/telefone com ou sem máscara).
 */
export function matchesSearch(fields: Array<string | null | undefined>, term: string): boolean {
  const t = normalizeText(term)
  if (!t) return true
  const td = onlyDigits(term)
  for (const field of fields) {
    const text = normalizeText(field)
    if (text && text.includes(t)) return true
    if (td.length >= 2) {
      const digits = onlyDigits(field)
      if (digits && digits.includes(td)) return true
    }
  }
  return false
}

/** Converte "YYYY-MM-DD" (ou ISO) em Date UTC no início do dia. */
export function parseDayStart(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00.000Z`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()))
}

/** Converte "YYYY-MM-DD" (ou ISO) em Date UTC no fim do dia. */
export function parseDayEnd(value: unknown): Date | null {
  const start = parseDayStart(value)
  if (!start) return null
  return new Date(start.getTime() + 86_400_000 - 1)
}

/** Formata Date como YYYY-MM-DD (UTC). */
export function isoDay(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10)
}
