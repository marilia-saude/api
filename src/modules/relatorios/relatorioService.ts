import tb_cirurgias from '../../domain/schemas/tb_cirurgias.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_autorizacoes from '../../domain/schemas/tb_autorizacoes.ts'
import tb_opme from '../../domain/schemas/tb_opme.ts'
import tb_agendamentos from '../../domain/schemas/tb_agendamentos.ts'
import tb_lancamentos from '../../domain/schemas/tb_lancamentos.ts'
import type { RelatorioTipo } from '../../domain/schemas/tb_relatorios.ts'
import { isoDay, parseDayEnd, parseDayStart } from '../../helpers/search.ts'
import { str } from '../../helpers/http.ts'

export const RELATORIO_TIPOS: RelatorioTipo[] = ['cirurgias', 'financeiro', 'autorizacoes', 'geral']

export interface RelatorioFiltros {
  tipo: RelatorioTipo
  dataInicio: string | null
  dataFim: string | null
  medicoId: string | null
  pacienteId: string | null
}

export interface RelatorioCirurgia {
  numero: number
  pacienteNome: string
  pacienteCpf: string | null
  pacienteCarteirinha: string | null
  pacienteConvenio: string | null
  pacienteTelefone: string | null
  pacienteDataNascimento: string | null
  medicoNome: string
  medicoCrm: string
  medicoUf: string
  medicoEspecialidade: string
  procedimento: string
  hospital: string | null
  tipo: string
  solicitacao: string
  status: string
  etapa: string
  dataPrevista: string | null
  dataRealizacao: string | null
  guia: string | null
  validadeAut: string | null
  envio: string | null
  repasse: string | null
  temOpme: boolean
  cobranca: string
  motivo: string | null
  observacoes: string | null
  opmeItens: Array<{ item: string; quantidade: number; status: string; fornecedor: string | null }>
  autorizacoes: Array<{
    convenio: string
    guia: string | null
    status: string
    validade: string | null
    observacoes: string | null
  }>
  agendamentos: Array<{ data: string | null; sala: string | null; status: string; observacoes: string | null }>
}

export interface RelatorioFinanceiroItem {
  data: string | null
  descricao: string
  tipo: string
  valor: number
  status: string
  categoria: string | null
  pacienteNome: string | null
  medicoNome: string | null
  procedimento: string | null
}

export interface RelatorioAutorizacaoItem {
  dataSolicitacao: string | null
  convenio: string
  guia: string | null
  status: string
  validade: string | null
  observacoes: string | null
  pacienteNome: string
  medicoNome: string
  procedimento: string
}

export interface RelatorioResumo {
  totalCirurgias: number
  porSolicitacao: Record<string, number>
  porCobranca: Record<string, number>
  totalOpme: number
  /** Dados financeiros: presentes apenas para administradores. */
  totalFinanceiro?: number
  receitas?: number
  despesas?: number
  saldo?: number
  pendente?: number
  totalAutorizacoes: number
  autorizacoesPendentes: number
  autorizacoesAprovadas: number
  autorizacoesNegadas: number
}

export interface RelatorioDados {
  tipo: RelatorioTipo
  titulo: string
  geradoEm: string
  filtros: {
    tipo: RelatorioTipo
    dataInicio: string | null
    dataFim: string | null
    medicoId: string | null
    medicoNome: string | null
    pacienteId: string | null
    pacienteNome: string | null
  }
  resumo: RelatorioResumo
  cirurgias?: RelatorioCirurgia[]
  financeiro?: RelatorioFinanceiroItem[]
  autorizacoes?: RelatorioAutorizacaoItem[]
}

export function parseRelatorioFiltros(input: Record<string, unknown>): {
  filtros: RelatorioFiltros
  error: string | null
} {
  const tipoRaw = str(input['tipo']) || 'cirurgias'
  if (!RELATORIO_TIPOS.includes(tipoRaw as RelatorioTipo)) {
    return {
      filtros: { tipo: 'cirurgias', dataInicio: null, dataFim: null, medicoId: null, pacienteId: null },
      error: 'Tipo de relatório inválido.',
    }
  }
  const dataInicioRaw = str(input['dataInicio'])
  const dataFimRaw = str(input['dataFim'])
  const inicio = dataInicioRaw ? parseDayStart(dataInicioRaw) : null
  const fim = dataFimRaw ? parseDayEnd(dataFimRaw) : null
  if (dataInicioRaw && !inicio) return { filtros: { tipo: 'cirurgias', dataInicio: null, dataFim: null, medicoId: null, pacienteId: null }, error: 'Data inicial inválida.' }
  if (dataFimRaw && !fim) return { filtros: { tipo: 'cirurgias', dataInicio: null, dataFim: null, medicoId: null, pacienteId: null }, error: 'Data final inválida.' }
  if (inicio && fim && inicio.getTime() > fim.getTime()) {
    return { filtros: { tipo: 'cirurgias', dataInicio: null, dataFim: null, medicoId: null, pacienteId: null }, error: 'A data inicial deve ser anterior ou igual à data final.' }
  }
  return {
    filtros: {
      tipo: tipoRaw as RelatorioTipo,
      dataInicio: inicio ? isoDay(inicio) : null,
      dataFim: fim ? isoDay(fim) : null,
      medicoId: str(input['medicoId']) || null,
      pacienteId: str(input['pacienteId']) || null,
    },
    error: null,
  }
}

function dentroDoPeriodo(referencia: Date | null, inicio: Date | null, fim: Date | null): boolean {
  if (!inicio && !fim) return true
  if (!referencia || Number.isNaN(referencia.getTime())) return false
  if (inicio && referencia.getTime() < inicio.getTime()) return false
  if (fim && referencia.getTime() > fim.getTime()) return false
  return true
}

function tituloPorTipo(tipo: RelatorioTipo): string {
  switch (tipo) {
    case 'financeiro':
      return 'Relatório financeiro'
    case 'autorizacoes':
      return 'Relatório de autorizações'
    case 'geral':
      return 'Relatório geral'
    default:
      return 'Relatório de cirurgias'
  }
}

export async function gerarRelatorio(
  userId: string,
  filtros: RelatorioFiltros,
  extra?: { cirurgiaId?: string; incluirFinanceiro?: boolean },
): Promise<{
  dados: RelatorioDados
  medicoNome: string | null
  pacienteNome: string | null
  periodoInicio: Date | null
  periodoFim: Date | null
}> {
  const inicio = filtros.dataInicio ? parseDayStart(filtros.dataInicio) : null
  const fim = filtros.dataFim ? parseDayEnd(filtros.dataFim) : null
  const incluirFinanceiro = extra?.incluirFinanceiro !== false

  // Rascunhos não entram em relatórios (mesma regra do resumo de solicitações):
  // nem a cirurgia, nem autorizações/OPME/agenda/lançamentos vinculados a ela.
  const [cirurgiasTodos, pacientes, medicos, autorizacoesRaw, opmeRaw, agendamentosRaw, lancamentosRaw] =
    await Promise.all([
      tb_cirurgias.find({ userId }).sort({ dataPrevista: 1, createdAt: -1 }).limit(2000).lean(),
      tb_pacientes.find({ userId }).limit(3000).lean(),
      tb_medicos.find({ userId }).limit(1000).lean(),
      tb_autorizacoes.find({ userId }).sort({ createdAt: -1 }).limit(3000).lean(),
      tb_opme.find({ userId }).limit(3000).lean(),
      tb_agendamentos.find({ userId }).sort({ data: 1 }).limit(3000).lean(),
      incluirFinanceiro ? tb_lancamentos.find({ userId }).sort({ data: -1 }).limit(3000).lean() : Promise.resolve([]),
    ])

  const rascunhoIds = new Set(cirurgiasTodos.filter((c) => c.rascunho).map((c) => String(c.id)))
  const semCirurgiaRascunho = <T extends { cirurgiaId?: string | null }>(rows: T[]): T[] =>
    rows.filter((row) => !row.cirurgiaId || !rascunhoIds.has(String(row.cirurgiaId)))
  const cirurgiasAll = cirurgiasTodos.filter((c) => !c.rascunho)
  const autorizacoesAll = semCirurgiaRascunho(autorizacoesRaw)
  const opmeAll = semCirurgiaRascunho(opmeRaw)
  const agendamentosAll = semCirurgiaRascunho(agendamentosRaw)
  const lancamentosAll = semCirurgiaRascunho(lancamentosRaw)

  const pacienteMap = new Map(pacientes.map((p) => [p.id, p]))
  const medicoMap = new Map(medicos.map((m) => [m.id, m]))
  const cirurgiaMap = new Map(cirurgiasAll.map((c) => [c.id, c]))

  const autorizacoesPorCirurgia = new Map<string, typeof autorizacoesAll>()
  for (const a of autorizacoesAll) {
    const list = autorizacoesPorCirurgia.get(a.cirurgiaId) ?? []
    list.push(a)
    autorizacoesPorCirurgia.set(a.cirurgiaId, list)
  }
  const opmePorCirurgia = new Map<string, typeof opmeAll>()
  for (const o of opmeAll) {
    const list = opmePorCirurgia.get(o.cirurgiaId) ?? []
    list.push(o)
    opmePorCirurgia.set(o.cirurgiaId, list)
  }
  const agendaPorCirurgia = new Map<string, typeof agendamentosAll>()
  for (const a of agendamentosAll) {
    const list = agendaPorCirurgia.get(a.cirurgiaId) ?? []
    list.push(a)
    agendaPorCirurgia.set(a.cirurgiaId, list)
  }

  const cirurgiasFiltradas = cirurgiasAll.filter((c) => {
    if (extra?.cirurgiaId && c.id !== extra.cirurgiaId) return false
    if (filtros.medicoId && c.medicoId !== filtros.medicoId) return false
    if (filtros.pacienteId && c.pacienteId !== filtros.pacienteId) return false
    const referencia = c.dataPrevista ?? c.dataRealizacao ?? c.createdAt
    return dentroDoPeriodo(referencia ? new Date(referencia) : null, inicio, fim)
  })

  const cirurgias: RelatorioCirurgia[] = cirurgiasFiltradas.map((c, index) => {
    const paciente = pacienteMap.get(c.pacienteId)
    const medico = medicoMap.get(c.medicoId)
    const autorizacoesDaCirurgia = autorizacoesPorCirurgia.get(c.id) ?? []
    return {
      numero: index + 1,
      pacienteNome: paciente?.nome ?? '—',
      pacienteCpf: paciente?.cpf ?? null,
      pacienteCarteirinha: paciente?.carteirinha ?? null,
      pacienteConvenio: paciente?.convenio ?? null,
      pacienteTelefone: paciente?.telefone ?? null,
      pacienteDataNascimento: paciente?.dataNascimento ? isoDay(paciente.dataNascimento) : null,
      medicoNome: medico?.nome ?? '—',
      medicoCrm: medico ? `${medico.crm}/${medico.uf}` : '—',
      medicoUf: medico?.uf ?? '',
      medicoEspecialidade: medico?.especialidade ?? '—',
      procedimento: c.procedimento,
      hospital: c.hospital ?? null,
      tipo: c.tipo,
      solicitacao: c.solicitacao,
      status: c.status,
      etapa: c.etapa,
      dataPrevista: c.dataPrevista ? isoDay(c.dataPrevista) : null,
      dataRealizacao: c.dataRealizacao ? isoDay(c.dataRealizacao) : null,
      guia: c.guia ?? autorizacoesDaCirurgia[0]?.guia ?? null,
      validadeAut: c.validadeAut ? isoDay(c.validadeAut) : null,
      envio: c.envio ?? null,
      repasse: incluirFinanceiro ? (c.repasse ?? null) : null,
      temOpme: Boolean(c.temOpme),
      cobranca: c.cobranca,
      motivo: c.motivo ?? null,
      observacoes: c.observacoes ?? null,
      opmeItens: (opmePorCirurgia.get(c.id) ?? []).map((o) => ({
        item: o.item,
        quantidade: o.quantidade,
        status: o.status,
        fornecedor: o.fornecedor ?? null,
      })),
      autorizacoes: autorizacoesDaCirurgia.map((a) => ({
        convenio: a.convenio,
        guia: a.guia ?? null,
        status: a.status,
        validade: a.validade ? isoDay(a.validade) : null,
        observacoes: a.observacoes ?? null,
      })),
      agendamentos: (agendaPorCirurgia.get(c.id) ?? []).map((a) => ({
        data: a.data ? a.data.toISOString() : null,
        sala: a.sala ?? null,
        status: a.status,
        observacoes: a.observacoes ?? null,
      })),
    }
  })

  const financeiroFiltrado = (incluirFinanceiro ? lancamentosAll : [])
    .filter((l) => {
      if (extra?.cirurgiaId && l.cirurgiaId !== extra.cirurgiaId) return false
      const cirurgia = l.cirurgiaId ? cirurgiaMap.get(l.cirurgiaId) : undefined
      const pacienteId = l.pacienteId ?? cirurgia?.pacienteId ?? null
      const medicoId = l.medicoId ?? cirurgia?.medicoId ?? null
      if (filtros.medicoId && medicoId !== filtros.medicoId) return false
      if (filtros.pacienteId && pacienteId !== filtros.pacienteId) return false
      return dentroDoPeriodo(l.data ? new Date(l.data) : null, inicio, fim)
    })
    .map<RelatorioFinanceiroItem>((l) => {
      const cirurgia = l.cirurgiaId ? cirurgiaMap.get(l.cirurgiaId) : undefined
      const pacienteId = l.pacienteId ?? cirurgia?.pacienteId ?? null
      const medicoId = l.medicoId ?? cirurgia?.medicoId ?? null
      return {
        data: l.data ? isoDay(l.data) : null,
        descricao: l.descricao,
        tipo: l.tipo,
        valor: l.valor,
        status: l.status,
        categoria: l.categoria ?? null,
        pacienteNome: pacienteId ? pacienteMap.get(pacienteId)?.nome ?? null : null,
        medicoNome: medicoId ? medicoMap.get(medicoId)?.nome ?? null : null,
        procedimento: cirurgia?.procedimento ?? null,
      }
    })

  const autorizacoesFiltradas = autorizacoesAll
    .filter((a) => {
      const cirurgia = cirurgiaMap.get(a.cirurgiaId)
      if (filtros.medicoId && cirurgia?.medicoId !== filtros.medicoId) return false
      if (filtros.pacienteId && cirurgia?.pacienteId !== filtros.pacienteId) return false
      return dentroDoPeriodo(a.createdAt ? new Date(a.createdAt) : a.validade ? new Date(a.validade) : null, inicio, fim)
    })
    .map<RelatorioAutorizacaoItem>((a) => {
      const cirurgia = cirurgiaMap.get(a.cirurgiaId)
      return {
        dataSolicitacao: a.createdAt ? isoDay(a.createdAt) : null,
        convenio: a.convenio,
        guia: a.guia ?? null,
        status: a.status,
        validade: a.validade ? isoDay(a.validade) : null,
        observacoes: a.observacoes ?? null,
        pacienteNome: cirurgia ? pacienteMap.get(cirurgia.pacienteId)?.nome ?? '—' : '—',
        medicoNome: cirurgia ? medicoMap.get(cirurgia.medicoId)?.nome ?? '—' : '—',
        procedimento: cirurgia?.procedimento ?? '—',
      }
    })

  const porSolicitacao: Record<string, number> = {}
  const porCobranca: Record<string, number> = {}
  for (const c of cirurgias) {
    porSolicitacao[c.solicitacao] = (porSolicitacao[c.solicitacao] ?? 0) + 1
    porCobranca[c.cobranca] = (porCobranca[c.cobranca] ?? 0) + 1
  }
  let receitas = 0
  let despesas = 0
  let pendente = 0
  for (const l of financeiroFiltrado) {
    if (l.tipo === 'receita') receitas += l.valor
    else despesas += l.valor
    if (l.status === 'pendente') pendente += l.valor
  }
  const resumo: RelatorioResumo = {
    totalCirurgias: cirurgias.length,
    porSolicitacao,
    porCobranca,
    totalOpme: cirurgias.filter((c) => c.temOpme).length,
    totalAutorizacoes: autorizacoesFiltradas.length,
    autorizacoesPendentes: autorizacoesFiltradas.filter((a) => a.status === 'pendente').length,
    autorizacoesAprovadas: autorizacoesFiltradas.filter((a) => a.status === 'aprovada').length,
    autorizacoesNegadas: autorizacoesFiltradas.filter((a) => a.status === 'negada').length,
  }
  if (incluirFinanceiro) {
    resumo.totalFinanceiro = financeiroFiltrado.length
    resumo.receitas = receitas
    resumo.despesas = despesas
    resumo.saldo = receitas - despesas
    resumo.pendente = pendente
  }

  const medico = filtros.medicoId ? medicoMap.get(filtros.medicoId) : undefined
  const paciente = filtros.pacienteId ? pacienteMap.get(filtros.pacienteId) : undefined

  const dados: RelatorioDados = {
    tipo: filtros.tipo,
    titulo: tituloPorTipo(filtros.tipo),
    geradoEm: new Date().toISOString(),
    filtros: {
      tipo: filtros.tipo,
      dataInicio: filtros.dataInicio,
      dataFim: filtros.dataFim,
      medicoId: filtros.medicoId,
      medicoNome: medico?.nome ?? null,
      pacienteId: filtros.pacienteId,
      pacienteNome: paciente?.nome ?? null,
    },
    resumo,
  }
  if (filtros.tipo === 'cirurgias' || filtros.tipo === 'geral') dados.cirurgias = cirurgias
  if (incluirFinanceiro && (filtros.tipo === 'financeiro' || filtros.tipo === 'geral')) dados.financeiro = financeiroFiltrado
  if (filtros.tipo === 'autorizacoes' || filtros.tipo === 'geral') dados.autorizacoes = autorizacoesFiltradas

  return {
    dados,
    medicoNome: medico?.nome ?? null,
    pacienteNome: paciente?.nome ?? null,
    periodoInicio: inicio,
    periodoFim: fim,
  }
}

/** Remove dados financeiros de um relatório/snapshot antes de devolvê-lo a não-administradores. */
export function redigirDadosFinanceiros(dados: RelatorioDados): RelatorioDados {
  const clone = JSON.parse(JSON.stringify(dados)) as RelatorioDados
  delete clone.financeiro
  // Snapshots antigos podem não ter `resumo`; nunca quebrar a leitura por isso.
  if (clone.resumo && typeof clone.resumo === 'object') {
    delete clone.resumo.totalFinanceiro
    delete clone.resumo.receitas
    delete clone.resumo.despesas
    delete clone.resumo.saldo
    delete clone.resumo.pendente
  }
  if (Array.isArray(clone.cirurgias)) {
    for (const cirurgia of clone.cirurgias) {
      cirurgia.repasse = null
    }
  }
  return clone
}

/** Remove chaves financeiras de um resumo (usado na listagem de relatórios salvos). */
export function redigirResumoFinanceiro(resumo: Record<string, unknown>): Record<string, unknown> {
  const clone = { ...resumo }
  delete clone['totalFinanceiro']
  delete clone['receitas']
  delete clone['despesas']
  delete clone['saldo']
  delete clone['pendente']
  return clone
}
