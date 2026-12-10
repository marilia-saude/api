// ============================================================================
// Regras de plano compartilhadas pela API.
// O código do plano é um slug livre no banco, mas estes são os níveis vendidos
// hoje: free (grátis), basic e pro. `plus` é o nome antigo do Basic e continua
// sendo aceito para não quebrar contas criadas antes da renomeação.
// ============================================================================

export const PLAN_CODES = ['free', 'basic', 'pro'] as const
export type PlanCode = (typeof PLAN_CODES)[number]

/** Normaliza o plano salvo no usuário (legado `plus` → `basic`). */
export function normalizePlanCode(value: string | null | undefined): string {
  const code = String(value ?? '').trim().toLowerCase()
  if (!code) return 'free'
  return code === 'plus' ? 'basic' : code
}

/** Plano pago: qualquer nível diferente de `free` (inclui planos customizados). */
export function isPaidPlan(value: string | null | undefined): boolean {
  return normalizePlanCode(value) !== 'free'
}

/**
 * Catálogo de RECURSOS que um plano pode liberar dentro da plataforma.
 * A chave é estável (usada no banco e na API); o valor é o rótulo humano.
 */
export const PLAN_RESOURCE_LABELS = {
  transactions: 'Lançamentos',
  budgets: 'Orçamentos',
  goals: 'Metas',
  projects: 'Projetos e tarefas',
  simulators: 'Simuladores',
  projections: 'Projeções',
  library: 'Biblioteca',
  videos: 'Vídeos',
  store: 'Loja de serviços',
  exportData: 'Exportação de dados',
} as const

export type PlanResource = keyof typeof PLAN_RESOURCE_LABELS
export const PLAN_RESOURCE_KEYS = Object.keys(PLAN_RESOURCE_LABELS) as PlanResource[]

export type PlanResources = Record<PlanResource, boolean>

/**
 * Matriz de acesso por nível, definida pelo produto:
 * - Free: só lançamentos;
 * - Basic: lançamentos + orçamentos + exportação;
 * - Pro: tudo (metas, projetos, simuladores, projeções, biblioteca, vídeos).
 * A loja fica aberta em todos os planos, porque é onde o usuário faz upgrade.
 */
const FREE_RESOURCES: PlanResources = {
  transactions: true,
  budgets: false,
  goals: false,
  projects: false,
  simulators: false,
  projections: false,
  library: false,
  videos: false,
  // Loja de serviços está oculta enquanto o catálogo não volta.
  store: false,
  exportData: false,
}

const BASIC_RESOURCES: PlanResources = {
  ...FREE_RESOURCES,
  budgets: true,
  exportData: true,
}

const PRO_RESOURCES: PlanResources = {
  transactions: true,
  budgets: true,
  goals: true,
  projects: true,
  simulators: true,
  projections: true,
  library: true,
  videos: true,
  // Loja de serviços está oculta enquanto o catálogo não volta.
  store: false,
  exportData: true,
}

/** Recursos padrão por nível (o admin pode sobrescrever no painel). */
export function defaultResourcesForPlan(value: string | null | undefined): PlanResources {
  const code = normalizePlanCode(value)
  if (code === 'pro') return { ...PRO_RESOURCES }
  if (code === 'basic') return { ...BASIC_RESOURCES }
  return { ...FREE_RESOURCES }
}

/** Versão da matriz acima. Subir esse número força a migração nos planos. */
export const PLAN_MATRIX_VERSION = 3

/** Chamada curta do plano, mostrada abaixo do nome. */
export function defaultTaglineForPlan(value: string | null | undefined): string {
  const code = normalizePlanCode(value)
  if (code === 'pro') return 'Todos os recursos, com metas, projeções e biblioteca.'
  if (code === 'basic') return 'Lançamentos, orçamentos e exportação dos seus dados.'
  return 'O essencial: lançamentos organizados e o mês na tela.'
}

/** Texto de recursos mostrado no card do plano. */
export function defaultFeaturesForPlan(value: string | null | undefined): string[] {
  const code = normalizePlanCode(value)
  if (code === 'pro') {
    return [
      'Tudo do Basic',
      'Metas e projetos com progresso',
      'Simuladores de financiamento',
      'Projeções de saldo e cenários',
      'Biblioteca e vídeos',
    ]
  }
  if (code === 'basic') {
    return [
      'Tudo do Free',
      'Orçamentos com teto por categoria e alertas',
      'Exportação completa em PDF e CSV',
    ]
  }
  return [
    'Lançamentos e categorias ilimitados',
    'Painel do mês com saldo e evolução',
    'Acesso pelo navegador, sem instalar',
  ]
}

/** Garante que o mapa tenha todas as chaves, sem confiar em dados parciais. */
export function fillPlanResources(
  partial: Partial<Record<string, boolean>> | null | undefined,
  fallback: PlanResources,
): PlanResources {
  const result = { ...fallback }
  if (!partial) return result
  for (const resource of PLAN_RESOURCE_KEYS) {
    const value = partial[resource]
    if (typeof value === 'boolean') result[resource] = value
  }
  return result
}
