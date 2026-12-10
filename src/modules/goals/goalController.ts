import type { Request, Response } from 'express'
import tb_goals from '../../domain/schemas/tb_goals.ts'
import tb_projects from '../../domain/schemas/tb_projects.ts'
import { authUserId, num, sendData, sendError, str } from '../../helpers/http.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export default class GoalController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const goals = await tb_goals.find({ userId }).sort({ status: 1, createdAt: -1 }).lean()
    return sendData(res, goals)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const title = str(req.body['title'])
    const targetAmount = num(req.body['targetAmount'])
    const savedAmount = num(req.body['savedAmount'])
    const deadline = parseDate(req.body['deadline'])

    if (title.length < 2) return sendError(res, 400, 'Informe o nome da meta.')
    if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
      return sendError(res, 400, 'O valor alvo deve ser maior que zero.')
    }

    const created = await tb_goals.create({
      userId,
      title,
      description: str(req.body['description']) || null,
      targetAmount,
      savedAmount: Number.isFinite(savedAmount) && savedAmount >= 0 ? savedAmount : 0,
      deadline,
    })

    return sendData(res, created.toObject(), 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const goalId = str(req.params['goalId'])
    const title = str(req.body['title'])
    const targetAmount = num(req.body['targetAmount'])
    const savedAmount = num(req.body['savedAmount'])
    const status = str(req.body['status']) || 'active'

    if (title.length < 2) return sendError(res, 400, 'Informe o nome da meta.')
    if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
      return sendError(res, 400, 'O valor alvo deve ser maior que zero.')
    }
    if (!['active', 'completed', 'archived'].includes(status)) {
      return sendError(res, 400, 'Status inválido.')
    }

    const updated = await tb_goals
      .findOneAndUpdate(
        { id: goalId, userId },
        {
          $set: {
            title,
            description: str(req.body['description']) || null,
            targetAmount,
            savedAmount: Number.isFinite(savedAmount) && savedAmount >= 0 ? savedAmount : 0,
            deadline: parseDate(req.body['deadline']),
            status,
          },
        },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Meta não encontrada.')
    return sendData(res, updated)
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const goalId = str(req.params['goalId'])
    const removed = await tb_goals.findOneAndDelete({ id: goalId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Meta não encontrada.')

    await tb_projects.updateMany({ userId, goalId }, { $set: { goalId: null } })

    return sendData(res, { message: 'Meta removida.' })
  }
}
