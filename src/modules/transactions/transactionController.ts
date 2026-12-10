import type { Request, Response } from 'express'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import tb_transactions from '../../domain/schemas/tb_transactions.ts'
import {
  authUserId,
  isMonth,
  monthRange,
  num,
  sendData,
  sendError,
  str,
} from '../../helpers/http.ts'

const MAX_ITEMS = 2000

interface CategoryRecord {
  id: string
  name: string
}

interface TransactionInput {
  type: 'income' | 'expense'
  amount: number
  title: string
  description: string | null
  categoryId: string
  categoryName: string
  date: Date
  kind: 'fixed' | 'variable'
  status: 'paid' | 'pending'
  notes: string | null
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

async function validateInput(
  userId: string,
  body: Record<string, unknown>,
): Promise<{ input?: TransactionInput; error?: string }> {
  const type = str(body['type'])
  const amount = num(body['amount'])
  const title = str(body['title'])
  const categoryId = str(body['categoryId'])
  const date = parseDate(body['date'])
  const kind = str(body['kind']) || 'variable'
  const status = str(body['status']) || 'pending'

  if (!['income', 'expense'].includes(type)) return { error: 'Tipo deve ser income ou expense.' }
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Valor deve ser maior que zero.' }
  if (title.length < 2) return { error: 'Informe uma descrição para o lançamento.' }
  if (!categoryId) return { error: 'Informe a categoria.' }
  if (!date) return { error: 'Data inválida.' }
  if (!['fixed', 'variable'].includes(kind)) return { error: 'Tipo de gasto deve ser fixed ou variable.' }
  if (!['paid', 'pending'].includes(status)) return { error: 'Status deve ser paid ou pending.' }

  const category = (await tb_categories.findOne({ id: categoryId, userId }).lean()) as CategoryRecord | null
  if (!category) return { error: 'Categoria não encontrada.' }

  return {
    input: {
      type: type as 'income' | 'expense',
      amount,
      title,
      description: str(body['description']) || null,
      categoryId,
      categoryName: category.name,
      date,
      kind: kind as 'fixed' | 'variable',
      status: status as 'paid' | 'pending',
      notes: str(body['notes']) || null,
    },
  }
}

export default class TransactionController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const filter: Record<string, unknown> = { userId }

    const month = str(req.query['month'])
    const startDate = str(req.query['startDate'])
    const endDate = str(req.query['endDate'])

    if (month) {
      if (!isMonth(month)) return sendError(res, 400, 'Mês inválido. Use YYYY-MM.')
      const range = monthRange(month)
      filter['date'] = { $gte: range.start, $lt: range.end }
    } else if (startDate || endDate) {
      const range: Record<string, Date> = {}
      const start = parseDate(startDate)
      const end = parseDate(endDate)
      if (start) range['$gte'] = start
      if (end) range['$lt'] = end
      filter['date'] = range
    }

    const type = str(req.query['type'])
    const categoryId = str(req.query['categoryId'])
    const status = str(req.query['status'])
    const search = str(req.query['search'])

    if (type) filter['type'] = type
    if (categoryId) filter['categoryId'] = categoryId
    if (status) filter['status'] = status
    if (search) filter['title'] = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }

    const transactions = await tb_transactions
      .find(filter)
      .sort({ date: -1, createdAt: -1 })
      .limit(MAX_ITEMS)
      .lean()

    return sendData(res, transactions)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const { input, error } = await validateInput(userId, req.body as Record<string, unknown>)
    if (!input) return sendError(res, 400, error ?? 'Dados inválidos.')

    const created = await tb_transactions.create({ ...input, userId })
    return sendData(res, created.toObject(), 201)
  }

  static async createBatch(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const rawItems = req.body?.['items']
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      return sendError(res, 400, 'Envie uma lista de lançamentos.')
    }
    if (rawItems.length > 1000) return sendError(res, 400, 'Máximo de 1000 lançamentos por importação.')

    const valid: TransactionInput[] = []
    const skipped: number[] = []

    for (let index = 0; index < rawItems.length; index += 1) {
      const item = rawItems[index] as Record<string, unknown>
      const { input } = await validateInput(userId, item)
      if (input) valid.push(input)
      else skipped.push(index)
    }

    if (valid.length > 0) {
      await tb_transactions.insertMany(valid.map((input) => ({ ...input, userId })))
    }

    return sendData(res, { created: valid.length, skipped }, 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const transactionId = str(req.params['transactionId'])
    const existing = await tb_transactions.findOne({ id: transactionId, userId }).lean()
    if (!existing) return sendError(res, 404, 'Lançamento não encontrado.')

    const body = {
      ...(existing as unknown as Record<string, unknown>),
      ...(req.body as Record<string, unknown>),
    }
    const { input, error } = await validateInput(userId, body)
    if (!input) return sendError(res, 400, error ?? 'Dados inválidos.')

    const updated = await tb_transactions
      .findOneAndUpdate({ id: transactionId, userId }, { $set: input }, { new: true })
      .lean()

    return sendData(res, updated)
  }

  static async updateStatus(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const transactionId = str(req.params['transactionId'])
    const status = str(req.body['status'])
    if (!['paid', 'pending'].includes(status)) {
      return sendError(res, 400, 'Status deve ser paid ou pending.')
    }

    const updated = await tb_transactions
      .findOneAndUpdate({ id: transactionId, userId }, { $set: { status } }, { new: true })
      .lean()

    if (!updated) return sendError(res, 404, 'Lançamento não encontrado.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const transactionId = str(req.params['transactionId'])
    const removed = await tb_transactions.findOneAndDelete({ id: transactionId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Lançamento não encontrado.')

    return sendData(res, { message: 'Lançamento removido.' })
  }
}
