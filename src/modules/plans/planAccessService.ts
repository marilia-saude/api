import type { NextFunction, Request, Response } from 'express'
import tb_users from '../../domain/schemas/tb_users.ts'
import tb_plans from '../../domain/schemas/tb_plans.ts'
import tb_subscriptions, { type ISubscription } from '../../domain/schemas/tb_subscriptions.ts'
import { authUserId, sendError } from '../../helpers/http.ts'
import {
  PLAN_RESOURCE_LABELS,
  defaultResourcesForPlan,
  fillPlanResources,
  isPaidPlan,
  normalizePlanCode,
  type PlanResource,
  type PlanResources,
} from '../../constants/planAccess.ts'

const GRACE_MS = 24 * 60 * 60 * 1000

export interface PlanAccess {
  /** Plano efetivo para acesso (vira `free` quando a assinatura paga venceu). */
  plan: string
  /** Plano salvo no usuário (pode ser pago mesmo com acesso efetivo free). */
  billingPlan: string
  planName: string | null
  isPaid: boolean
  isAdmin: boolean
  /** Assinatura paga vencida/ausente: perdeu os extras, manteve a plataforma. */
  expired: boolean
  resources: PlanResources
  canExport: boolean
  source: 'default' | 'admin' | 'webhook' | 'unknown'
  subscriptionStatus: string | null
  currentPeriodEnd: Date | null
}

/** Uma assinatura concede acesso agora? (mesma ideia do projeto modelo) */
export function subscriptionGrantsAccess(subscription: ISubscription | null, now = new Date()): boolean {
  if (!subscription) return false
  const periodEnd = subscription.currentPeriodEnd

  if (subscription.status === 'canceled') {
    return subscription.cancelAtPeriodEnd && periodEnd !== null && periodEnd.getTime() > now.getTime()
  }

  if (!['active', 'trialing', 'past_due'].includes(subscription.status)) return false
  if (!periodEnd) return false
  return periodEnd.getTime() + GRACE_MS > now.getTime()
}

function denyAll(resources: PlanResources): PlanResources {
  const denied = { ...resources }
  for (const key of Object.keys(denied) as PlanResource[]) denied[key] = false
  return denied
}

function allowAll(resources: PlanResources): PlanResources {
  const allowed = { ...resources }
  for (const key of Object.keys(allowed) as PlanResource[]) allowed[key] = true
  return allowed
}

/**
 * Resolve o acesso do usuário a partir do tipo (admin/user), do plano salvo e
 * da assinatura mais recente. O banco é a fonte — nunca o token JWT.
 *
 * Regras:
 * - Admin nunca paga e tem todos os recursos liberados.
 * - Assinatura paga válida (ou liberação manual) → recursos do plano.
 * - Assinatura vencida/ausente → volta para os recursos do FREE: o usuário
 *   continua usando a plataforma, mas perde os extras do plano.
 */
export async function getPlanAccess(userId: string): Promise<PlanAccess> {
  const user = await tb_users.findOne({ id: userId }).lean()
  if (!user) {
    return {
      plan: 'free',
      billingPlan: 'free',
      planName: null,
      isPaid: false,
      isAdmin: false,
      expired: false,
      resources: denyAll(defaultResourcesForPlan('free')),
      canExport: false,
      source: 'unknown',
      subscriptionStatus: null,
      currentPeriodEnd: null,
    }
  }

  const isAdmin = (user.type ?? user.role) === 'admin'
  const billingPlan = normalizePlanCode(user.plan)

  const [planDoc, freePlanDoc, subscription] = await Promise.all([
    tb_plans.findOne({ code: billingPlan }).lean(),
    tb_plans.findOne({ code: 'free' }).lean(),
    tb_subscriptions.findOne({ userId }).sort({ createdAt: -1 }).lean(),
  ])

  const freeResources = fillPlanResources(
    freePlanDoc?.resources,
    defaultResourcesForPlan('free'),
  )
  const planResources = fillPlanResources(
    planDoc?.resources,
    defaultResourcesForPlan(billingPlan),
  )

  if (isAdmin) {
    return {
      plan: billingPlan,
      billingPlan,
      planName: planDoc?.name ?? null,
      isPaid: true,
      isAdmin: true,
      expired: false,
      resources: allowAll(planResources),
      canExport: true,
      source: 'admin',
      subscriptionStatus: subscription?.status ?? null,
      currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
    }
  }

  const paid = isPaidPlan(billingPlan)
  const manual = user.manualAccess === true
  const validSubscription = subscriptionGrantsAccess(subscription)

  if (!paid || manual || validSubscription) {
    return {
      plan: billingPlan,
      billingPlan,
      planName: planDoc?.name ?? null,
      isPaid: paid,
      isAdmin: false,
      expired: false,
      resources: planResources,
      canExport: planResources.exportData === true,
      source: user.planSource ?? 'default',
      subscriptionStatus: subscription?.status ?? null,
      currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
    }
  }

  // Plano pago sem pagamento válido: mantém a plataforma (free), perde extras.
  return {
    plan: 'free',
    billingPlan,
    planName: 'Free',
    isPaid: false,
    isAdmin: false,
    expired: true,
    resources: freeResources,
    canExport: freeResources.exportData === true,
    source: user.planSource ?? 'default',
    subscriptionStatus: subscription?.status ?? null,
    currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
  }
}

export function canPlanResource(access: PlanAccess, resource: PlanResource): boolean {
  return access.resources[resource] === true
}

/**
 * Middleware server-side. O botão desabilitado no FRONT é só UX; esta é a
 * proteção real contra chamadas diretas à API.
 */
export function requirePlanResource(resource: PlanResource, options: { allowAdmin?: boolean } = {}) {
  const allowAdmin = options.allowAdmin ?? true
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = authUserId(req)
      if (!userId) {
        sendError(res, 401, 'Sessão inválida.')
        return
      }
      if (allowAdmin && req.auth?.type === 'admin') {
        next()
        return
      }

      const access = await getPlanAccess(userId)
      if (!canPlanResource(access, resource)) {
        sendError(
          res,
          403,
          `${PLAN_RESOURCE_LABELS[resource]} não está incluído no seu plano. Faça upgrade para liberar.`,
        )
        return
      }

      next()
    } catch (error) {
      next(error)
    }
  }
}
