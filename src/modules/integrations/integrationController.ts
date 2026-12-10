import type { Request, Response } from 'express'
import { sendData, sendError, str } from '../../helpers/http.ts'

interface CacheEntry {
  expiresAt: number
  value: unknown
}

const cache = new Map<string, CacheEntry>()

async function fetchJson<T>(url: string, ttlMs: number): Promise<T> {
  const cached = cache.get(url)
  if (cached && cached.expiresAt > Date.now()) return cached.value as T

  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Serviço externo respondeu ${response.status}.`)

  const value = (await response.json()) as T
  cache.set(url, { expiresAt: Date.now() + ttlMs, value })
  return value
}

interface BcbPoint {
  data: string
  valor: string
}

function parseBcb(points: BcbPoint[]): { date: string; value: number }[] {
  return points.map((point) => ({ date: point.data, value: Number(point.valor) }))
}

async function bcbSeries(seriesId: number, last: number): Promise<{ date: string; value: number }[]> {
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${seriesId}/dados/ultimos/${last}?formato=json`
  const points = await fetchJson<BcbPoint[]>(url, 60 * 60 * 1000)
  return parseBcb(points)
}

export default class IntegrationController {
  static async selic(_req: Request, res: Response): Promise<Response> {
    try {
      const series = await bcbSeries(432, 1)
      return sendData(res, { name: 'Selic', unit: '% ao ano', latest: series[0] ?? null, series })
    } catch (error: unknown) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao consultar o Banco Central.')
    }
  }

  static async cdi(_req: Request, res: Response): Promise<Response> {
    try {
      const series = await bcbSeries(4389, 1)
      return sendData(res, { name: 'CDI', unit: '% ao ano', latest: series[0] ?? null, series })
    } catch (error: unknown) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao consultar o Banco Central.')
    }
  }

  static async ipca(_req: Request, res: Response): Promise<Response> {
    try {
      // A API do BCB devolve 304 sem corpo para "ultimos/12" na série 433.
      // Buscamos 13 pontos e usamos os 12 mais recentes.
      const all = await bcbSeries(433, 13)
      const series = all.slice(-12)
      return sendData(res, { name: 'IPCA', unit: '% ao mês', latest: series[series.length - 1] ?? null, series })
    } catch (error: unknown) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao consultar o Banco Central.')
    }
  }

  static async currency(req: Request, res: Response): Promise<Response> {
    const pairs = str(req.query['pairs']) || 'USD-BRL,EUR-BRL'
    if (!/^[A-Z]{3}-[A-Z]{3}(,[A-Z]{3}-[A-Z]{3}){0,9}$/.test(pairs)) {
      return sendError(res, 400, 'Informe pares no formato USD-BRL.')
    }

    try {
      const url = `https://economia.awesomeapi.com.br/json/last/${pairs}`
      const raw = await fetchJson<Record<string, Record<string, string>>>(url, 10 * 60 * 1000)
      const quotes = Object.values(raw).map((quote) => ({
        pair: `${quote['code']}-${quote['codein']}`,
        name: quote['name'] ?? '',
        bid: Number(quote['bid']),
        pctChange: Number(quote['pctChange']),
        updatedAt: quote['create_date'] ?? null,
      }))
      return sendData(res, quotes)
    } catch (error: unknown) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao consultar cotações.')
    }
  }

  static async holidays(req: Request, res: Response): Promise<Response> {
    const year = str(req.params['year'])
    if (!/^\d{4}$/.test(year)) return sendError(res, 400, 'Ano inválido.')

    try {
      const url = `https://brasilapi.com.br/api/feriados/v1/${year}`
      const holidays = await fetchJson<unknown[]>(url, 24 * 60 * 60 * 1000)
      return sendData(res, holidays)
    } catch (error: unknown) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Falha ao consultar feriados.')
    }
  }
}
