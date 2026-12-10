import type { Request, Response } from 'express'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import tb_transactions from '../../domain/schemas/tb_transactions.ts'
import tb_budgets from '../../domain/schemas/tb_budgets.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

export default class CategoryController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const categories = await tb_categories.find({ userId }).sort({ kind: 1, name: 1 }).lean()
    return sendData(res, categories)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const name = str(req.body['name'])
    const kind = str(req.body['kind'])
    const bucket = str(req.body['bucket']) || 'needs'
    const color = str(req.body['color']) || '#0e7c66'

    if (name.length < 2) return sendError(res, 400, 'Informe o nome da categoria.')
    if (!['income', 'expense'].includes(kind)) return sendError(res, 400, 'Tipo deve ser income ou expense.')
    if (!['needs', 'wants', 'savings'].includes(bucket)) {
      return sendError(res, 400, 'Grupo deve ser needs, wants ou savings.')
    }

    const duplicate = await tb_categories.findOne({
      userId,
      name,
      kind: kind as 'income' | 'expense',
    }).lean()
    if (duplicate) return sendError(res, 409, 'Já existe uma categoria com este nome.')

    const created = await tb_categories.create({
      userId,
      name,
      kind: kind as 'income' | 'expense',
      bucket: bucket as 'needs' | 'wants' | 'savings',
      color,
      isDefault: false,
    })
    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const id = str(req.params['categoryId'])
    const name = str(req.body['name'])
    const color = str(req.body['color'])
    const bucket = str(req.body['bucket'])

    if (name.length < 2) return sendError(res, 400, 'Informe o nome da categoria.')
    if (bucket && !['needs', 'wants', 'savings'].includes(bucket)) {
      return sendError(res, 400, 'Grupo deve ser needs, wants ou savings.')
    }

    const updated = await tb_categories
      .findOneAndUpdate(
        { id, userId },
        {
          $set: {
            name,
            ...(color ? { color } : {}),
            ...(bucket ? { bucket: bucket as 'needs' | 'wants' | 'savings' } : {}),
          },
        },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Categoria não encontrada.')

    // Mantém o nome desnormalizado nos lançamentos existentes.
    await tb_transactions.updateMany({ userId, categoryId: id }, { $set: { categoryName: name } })

    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const id = str(req.params['categoryId'])

    const [usedByTransactions, usedByBudgets] = await Promise.all([
      tb_transactions.countDocuments({ userId, categoryId: id }),
      tb_budgets.countDocuments({ userId, categoryId: id }),
    ])

    if (usedByTransactions > 0 || usedByBudgets > 0) {
      return sendError(
        res,
        409,
        'Esta categoria está em uso por lançamentos ou orçamentos. Reclassifique-os antes de remover.',
      )
    }

    const removed = await tb_categories.findOneAndDelete({ id, userId }).lean()
    if (!removed) return sendError(res, 404, 'Categoria não encontrada.')

    return sendData(res, { message: 'Categoria removida.' })
  }
}
