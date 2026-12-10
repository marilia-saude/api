import tb_plans from '../../domain/schemas/tb_plans.ts'
import tb_products from '../../domain/schemas/tb_products.ts'
import tb_users from '../../domain/schemas/tb_users.ts'
import {
  PLAN_MATRIX_VERSION,
  defaultFeaturesForPlan,
  defaultTaglineForPlan,
  defaultResourcesForPlan,
  fillPlanResources,
} from '../../constants/planAccess.ts'

let planMigrationDone = false

/**
 * Ajustes idempotentes do catálogo de planos:
 * - `plus` (nome antigo) vira `basic`;
 * - migra `entitlements.exportData` para o mapa `resources`;
 * - move contas antigas de `plus` para `basic`.
 */
export async function migratePlanCatalog(): Promise<void> {
  if (planMigrationDone) return
  planMigrationDone = true

  const [plus, basic] = await Promise.all([
    tb_plans.findOne({ code: 'plus' }).lean(),
    tb_plans.findOne({ code: 'basic' }).lean(),
  ])

  if (plus && !basic) {
    await tb_plans.updateOne(
      { id: plus.id },
      {
        $set: {
          code: 'basic',
          name: 'Basic',
          tagline: defaultTaglineForPlan('basic'),
        },
      },
    )
  } else if (plus && basic) {
    await tb_plans.updateOne(
      { id: plus.id },
      { $set: { name: 'Plus (legado)', active: false } },
    )
  }

  await tb_users.updateMany({ plan: 'plus' }, { $set: { plan: 'basic' } })

  // Matriz de acesso do produto (Free/Basic/Pro). Roda uma vez por versão.
  await applyPlanAccessMatrix()

  // Preenche todos os recursos e remove o campo antigo.
  const plans = await tb_plans.find().lean()
  for (const plan of plans) {
    const legacy = (plan as unknown as { entitlements?: { exportData?: boolean } }).entitlements
      ?.exportData
    const existing = (plan as unknown as { resources?: Record<string, boolean> }).resources
    const fallback = defaultResourcesForPlan(plan.code)
    const base =
      typeof legacy === 'boolean' ? { ...fallback, exportData: legacy } : fallback
    const resources = fillPlanResources(existing, base)

    await tb_plans.updateOne({ id: plan.id }, { $set: { resources } })
    // `entitlements` saiu do schema; o update nativo remove o campo antigo.
    await tb_plans.collection.updateOne({ id: plan.id }, { $unset: { entitlements: '' } })
  }
}

/**
 * Aplica a matriz de recursos por plano quando a versão muda.
 * É idempotente: planos já migrados são ignorados.
 */
async function applyPlanAccessMatrix(): Promise<void> {
  const stale = await tb_plans
    .find({
      code: { $in: ['free', 'basic', 'pro'] },
      $or: [{ matrixVersion: { $lt: PLAN_MATRIX_VERSION } }, { matrixVersion: { $exists: false } }],
    })
    .lean()

  for (const plan of stale) {
    await tb_plans.updateOne(
      { id: plan.id },
      {
        $set: {
          resources: defaultResourcesForPlan(plan.code),
          features: defaultFeaturesForPlan(plan.code),
          tagline: defaultTaglineForPlan(plan.code),
          matrixVersion: PLAN_MATRIX_VERSION,
        },
      },
    )
  }
}

/**
 * Catálogo inicial do Kalisto. Só roda quando as coleções estão vazias,
 * então nada é sobrescrito depois que a curadoria edita os itens.
 */
export async function ensureCatalogSeed(): Promise<void> {
  await migratePlanCatalog()

  const [planCount, productCount] = await Promise.all([
    tb_plans.countDocuments(),
    tb_products.countDocuments(),
  ])

  if (planCount === 0) {
    await tb_plans.insertMany([
      {
        code: 'free',
        name: 'Free',
        tagline: defaultTaglineForPlan('free'),
        priceMonthly: 0,
        features: defaultFeaturesForPlan('free'),
        resources: defaultResourcesForPlan('free'),
        matrixVersion: PLAN_MATRIX_VERSION,
        highlight: false,
        position: 0,
        active: true,
      },
      {
        code: 'basic',
        name: 'Basic',
        tagline: defaultTaglineForPlan('basic'),
        priceMonthly: 29.9,
        features: defaultFeaturesForPlan('basic'),
        resources: defaultResourcesForPlan('basic'),
        matrixVersion: PLAN_MATRIX_VERSION,
        highlight: true,
        position: 1,
        active: true,
      },
      {
        code: 'pro',
        name: 'Pro',
        tagline: defaultTaglineForPlan('pro'),
        priceMonthly: 59.9,
        features: defaultFeaturesForPlan('pro'),
        resources: defaultResourcesForPlan('pro'),
        matrixVersion: PLAN_MATRIX_VERSION,
        highlight: false,
        position: 2,
        active: true,
      },
    ])
  }

  if (productCount === 0) {
    await tb_products.insertMany([
      {
        slug: 'organizacao-financeira-do-zero',
        type: 'course',
        title: 'Organização financeira do zero',
        summary: 'Um método simples para sair do vermelho e montar seu primeiro orçamento.',
        description:
          'Curso gravado em 6 módulos curtos: diagnóstico, orçamento 50-30-20, dívidas, reserva de emergência, metas e rotina de revisão mensal.',
        price: 197,
        compareAtPrice: 297,
        durationLabel: '4 horas de vídeo',
        formatLabel: 'Online, acesso por 12 meses',
        includes: ['6 módulos em vídeo', 'Planilha de orçamento', 'Checklist de dívidas', 'Certificado'],
        accessUrl: null,
        featured: true,
        active: true,
        position: 0,
      },
      {
        slug: 'orientacao-financeira-individual',
        type: 'orientation',
        title: 'Orientação financeira individual',
        summary: 'Uma conversa de 60 minutos para destravar um ponto específico.',
        description:
          'Sessão individual por videochamada para revisar orçamento, dívidas ou decisões de compra. Você recebe um resumo com próximos passos.',
        price: 297,
        compareAtPrice: null,
        durationLabel: '60 minutos',
        formatLabel: 'Videochamada ao vivo',
        includes: ['Sessão de 60 min', 'Resumo com próximos passos', 'Gravação da chamada'],
        accessUrl: null,
        featured: true,
        active: true,
        position: 1,
      },
      {
        slug: 'acompanhamento-mensal',
        type: 'mentorship',
        title: 'Acompanhamento mensal (3 meses)',
        summary: 'Encontros mensais e suporte no WhatsApp para manter o ritmo.',
        description:
          'Três encontros de 45 minutos, um por mês, com metas entre as sessões e canal direto para dúvidas durante o período.',
        price: 897,
        compareAtPrice: 1_197,
        durationLabel: '3 meses',
        formatLabel: 'Online + suporte por mensagem',
        includes: ['3 encontros mensais', 'Metas entre sessões', 'Suporte por mensagem', 'Revisão de orçamento'],
        accessUrl: null,
        featured: false,
        active: true,
        position: 2,
      },
      {
        slug: 'consultoria-de-investimentos',
        type: 'consulting',
        title: 'Consultoria de investimentos',
        summary: 'Diagnóstico de carteira e plano de alocação alinhado aos seus objetivos.',
        description:
          'Análise da carteira atual, conversa sobre perfil de risco e entrega de um plano de alocação por escrito, sem recomendação de produtos específicos.',
        price: 1_200,
        compareAtPrice: null,
        durationLabel: '2 encontros',
        formatLabel: 'Online + relatório',
        includes: ['Diagnóstico da carteira', 'Plano de alocação', '2 encontros de 60 min', 'Relatório em PDF'],
        accessUrl: null,
        featured: false,
        active: true,
        position: 3,
      },
    ])
  }
}
