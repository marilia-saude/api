import type { Request, Response } from 'express'
import tb_users from '../../domain/schemas/tb_users.ts'
import tb_categories from '../../domain/schemas/tb_categories.ts'
import tb_transactions from '../../domain/schemas/tb_transactions.ts'
import tb_budgets from '../../domain/schemas/tb_budgets.ts'
import tb_goals from '../../domain/schemas/tb_goals.ts'
import tb_projects from '../../domain/schemas/tb_projects.ts'
import tb_tasks from '../../domain/schemas/tb_tasks.ts'
import tb_orders from '../../domain/schemas/tb_orders.ts'
import tb_subscriptions from '../../domain/schemas/tb_subscriptions.ts'
import { authUserId, sendData, sendError } from '../../helpers/http.ts'
import { getPlanAccess } from '../plans/planAccessService.ts'
import { normalizePlanCode } from '../../constants/planAccess.ts'

interface TaskLike {
  projectId: string
}

export default class ExportController {
  /** O FRONT usa isto para habilitar/desabilitar os botões sem adivinhar o plano. */
  static async capabilities(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const access = await getPlanAccess(userId)
    return sendData(res, {
      plan: access.plan,
      billingPlan: access.billingPlan,
      planName: access.planName,
      isPaid: access.isPaid,
      isAdmin: access.isAdmin,
      expired: access.expired,
      canExport: access.canExport,
      resources: access.resources,
      formats: ['pdf', 'csv'],
      requiredPlans: ['basic', 'pro'],
      subscriptionStatus: access.subscriptionStatus,
      currentPeriodEnd: access.currentPeriodEnd,
    })
  }

  /**
   * Exportação completa: todos os dados do usuário em um único payload.
   * A checagem de plano acontece no middleware E aqui (defesa em profundidade).
   */
  static async all(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const access = await getPlanAccess(userId)
    if (!access.canExport) {
      return sendError(res, 403, 'A exportação completa está disponível nos planos Basic e Pro.')
    }

    const [user, categories, transactions, budgets, goals, projects, tasks, orders, subscription] =
      await Promise.all([
        tb_users.findOne({ id: userId }).lean(),
        tb_categories.find({ userId }).sort({ name: 1 }).lean(),
        tb_transactions.find({ userId }).sort({ date: 1, createdAt: 1 }).lean(),
        tb_budgets.find({ userId }).sort({ createdAt: 1 }).lean(),
        tb_goals.find({ userId }).sort({ createdAt: 1 }).lean(),
        tb_projects.find({ userId }).sort({ createdAt: 1 }).lean(),
        tb_tasks.find({ userId }).sort({ status: 1, position: 1, createdAt: 1 }).lean(),
        tb_orders.find({ userId }).sort({ createdAt: 1 }).lean(),
        tb_subscriptions.findOne({ userId }).sort({ createdAt: -1 }).lean(),
      ])

    if (!user) return sendError(res, 404, 'Usuário não encontrado.')

    const tasksByProject = new Map<string, unknown[]>()
    for (const task of tasks as unknown as TaskLike[]) {
      const list = tasksByProject.get(task.projectId) ?? []
      list.push(task)
      tasksByProject.set(task.projectId, list)
    }

    return sendData(res, {
      generatedAt: new Date().toISOString(),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        type: user.type ?? user.role ?? 'user',
        role: user.type ?? user.role ?? 'user',
        plan: normalizePlanCode(user.plan),
        createdAt: user.createdAt,
      },
      categories,
      transactions,
      budgets,
      goals,
      projects: (projects as unknown as Array<{ id: string }>).map((project) => ({
        ...project,
        tasks: tasksByProject.get(project.id) ?? [],
      })),
      orders,
      subscription: subscription
        ? {
            provider: subscription.provider,
            planType: normalizePlanCode(subscription.planType),
            status: subscription.status,
            currentPeriodStart: subscription.currentPeriodStart,
            currentPeriodEnd: subscription.currentPeriodEnd,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          }
        : null,
    })
  }
}
