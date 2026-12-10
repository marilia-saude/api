import type { Request, Response } from 'express'
import tb_budgets from '../../domain/schemas/tb_budgets.ts'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import { authUserId, isMonth, num, sendData, sendError, str } from '../../helpers/http.ts'

interface CategoryRecord {
  id: string
  name: string
}

export default class BudgetController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const month = str(req.query['month'])
    if (month && !isMonth(month)) return sendError(res, 400, 'Mês inválido. Use YYYY-MM.')

    const filter: Record<string, unknown> = { userId }
    if (month) filter['$or'] = [{ month }, { month: null }]

    const budgets = await tb_budgets.find(filter).sort({ createdAt: 1 }).lean()
    return sendData(res, budgets)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const categoryId = str(req.body['categoryId'])
    const limitAmount = num(req.body['limitAmount'])
    const month = str(req.body['month'])

    if (!categoryId) return sendError(res, 400, 'Informe a categoria.')
    if (!Number.isFinite(limitAmount) || limitAmount <= 0) {
      return sendError(res, 400, 'O teto deve ser maior que zero.')
    }
    if (month && !isMonth(month)) return sendError(res, 400, 'Mês inválido. Use YYYY-MM.')

    const category = (await tb_categories.findOne({ id: categoryId, userId }).lean()) as CategoryRecord | null
    if (!category) return sendError(res, 404, 'Categoria não encontrada.')

    const duplicate = await tb_budgets.findOne({ userId, categoryId, month: month || null }).lean()
    if (duplicate) return sendError(res, 409, 'Já existe um teto para esta categoria neste período.')

    const created = await tb_budgets.create({
      userId,
      categoryId,
      categoryName: category.name,
      month: month || null,
      limitAmount,
    })

    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const budgetId = str(req.params['budgetId'])
    const limitAmount = num(req.body['limitAmount'])
    const month = str(req.body['month'])

    if (!Number.isFinite(limitAmount) || limitAmount <= 0) {
      return sendError(res, 400, 'O teto deve ser maior que zero.')
    }
    if (month && !isMonth(month)) return sendError(res, 400, 'Mês inválido. Use YYYY-MM.')

    const updated = await tb_budgets
      .findOneAndUpdate(
        { id: budgetId, userId },
        { $set: { limitAmount, month: month || null } },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Teto não encontrado.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const budgetId = str(req.params['budgetId'])
    const removed = await tb_budgets.findOneAndDelete({ id: budgetId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Teto não encontrado.')

    return sendData(res, { message: 'Teto removido.' })
  }
}
