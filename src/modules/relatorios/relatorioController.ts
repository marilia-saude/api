import type { Request, Response } from 'express'
import tb_relatorios from '../../domain/schemas/tb_relatorios.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'
import { isoDay, matchesSearch, parseDayEnd, parseDayStart } from '../../helpers/search.ts'
import {
  RELATORIO_TIPOS,
  gerarRelatorio,
  parseRelatorioFiltros,
  redigirDadosFinanceiros,
  redigirResumoFinanceiro,
  type RelatorioDados,
  type RelatorioFiltros,
} from './relatorioService.ts'
import type { RelatorioTipo } from '../../domain/schemas/tb_relatorios.ts'

function ehAdmin(req: Request): boolean {
  return req.auth?.type === 'admin'
}

interface ContextoFiltros {
  filtros?: RelatorioFiltros
  error?: string
}

async function resolverFiltros(userId: string, input: Record<string, unknown>): Promise<ContextoFiltros> {
  const parsed = parseRelatorioFiltros(input)
  if (parsed.error) return { error: parsed.error }
  const filtros = parsed.filtros
  if (filtros.medicoId) {
    const medico = await tb_medicos.exists({ id: filtros.medicoId, userId })
    if (!medico) return { error: 'Médico não encontrado.' }
  }
  if (filtros.pacienteId) {
    const paciente = await tb_pacientes.exists({ id: filtros.pacienteId, userId })
    if (!paciente) return { error: 'Paciente não encontrado.' }
  }
  return { filtros }
}

function inputDeRequisicao(req: Request): Record<string, unknown> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const nested = (body['filtros'] ?? {}) as Record<string, unknown>
  const fromQuery = req.method === 'GET' ? (req.query as Record<string, unknown>) : {}
  return {
    tipo: body['tipo'] ?? nested['tipo'] ?? fromQuery['tipo'],
    dataInicio: body['dataInicio'] ?? nested['dataInicio'] ?? fromQuery['dataInicio'],
    dataFim: body['dataFim'] ?? nested['dataFim'] ?? fromQuery['dataFim'],
    medicoId: body['medicoId'] ?? nested['medicoId'] ?? fromQuery['medicoId'],
    pacienteId: body['pacienteId'] ?? nested['pacienteId'] ?? fromQuery['pacienteId'],
  }
}

function intersectaPeriodo(
  reportInicio: Date | null,
  reportFim: Date | null,
  filtroInicio: Date | null,
  filtroFim: Date | null,
): boolean {
  const inicio = reportInicio ?? reportFim
  const fim = reportFim ?? reportInicio
  if (!inicio || !fim) return false
  if (filtroInicio && fim.getTime() < filtroInicio.getTime()) return false
  if (filtroFim && inicio.getTime() > filtroFim.getTime()) return false
  return true
}

export default class RelatorioController {
  /** POST /relatorios/gerar — gera os dados do relatório para visualização/exportação. */
  static async gerar(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const contexto = await resolverFiltros(userId, inputDeRequisicao(req))
    if (contexto.error || !contexto.filtros) return sendError(res, 400, contexto.error ?? 'Filtros inválidos.')
    const admin = ehAdmin(req)
    if (!admin && contexto.filtros.tipo === 'financeiro') {
      return sendError(res, 403, 'Relatórios financeiros são restritos a administradores.')
    }
    const resultado = await gerarRelatorio(userId, contexto.filtros, { incluirFinanceiro: admin })
    return sendData(res, resultado.dados)
  }

  /** POST /relatorios — salva um snapshot do relatório com nome/descrição. */
  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const nome = str(req.body?.['nome'])
    if (nome.length < 2) return sendError(res, 400, 'Informe um nome para o relatório.')
    const contexto = await resolverFiltros(userId, inputDeRequisicao(req))
    if (contexto.error || !contexto.filtros) return sendError(res, 400, contexto.error ?? 'Filtros inválidos.')
    const admin = ehAdmin(req)
    if (!admin && contexto.filtros.tipo === 'financeiro') {
      return sendError(res, 403, 'Relatórios financeiros são restritos a administradores.')
    }
    const resultado = await gerarRelatorio(userId, contexto.filtros, { incluirFinanceiro: admin })
    const dadosSalvar = admin ? resultado.dados : redigirDadosFinanceiros(resultado.dados)
    const created = await tb_relatorios.create({
      userId,
      nome,
      descricao: str(req.body?.['descricao']) || null,
      tipo: contexto.filtros.tipo,
      filtros: { ...contexto.filtros },
      dados: dadosSalvar as unknown as Record<string, unknown>,
      medicoId: contexto.filtros.medicoId,
      medicoNome: resultado.medicoNome,
      pacienteId: contexto.filtros.pacienteId,
      pacienteNome: resultado.pacienteNome,
      periodoInicio: resultado.periodoInicio,
      periodoFim: resultado.periodoFim,
    })
    return sendData(res, created.toObject(), 201)
  }

  /** GET /relatorios — lista relatórios salvos com busca por data, médico e paciente. */
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const search = str(req.query['search'])
    const tipo = str(req.query['tipo'])
    const medicoId = str(req.query['medicoId'])
    const pacienteId = str(req.query['pacienteId'])
    const dataInicioRaw = str(req.query['dataInicio'])
    const dataFimRaw = str(req.query['dataFim'])
    const filtroInicio = dataInicioRaw ? parseDayStart(dataInicioRaw) : null
    const filtroFim = dataFimRaw ? parseDayEnd(dataFimRaw) : null
    if (dataInicioRaw && !filtroInicio) return sendError(res, 400, 'Data inicial inválida.')
    if (dataFimRaw && !filtroFim) return sendError(res, 400, 'Data final inválida.')
    const docs = await tb_relatorios.find({ userId }).sort({ createdAt: -1 }).limit(1000).lean()
    const items = docs
      .filter((doc) => {
        // Relatórios financeiros (inclusive legados) não aparecem para não-admin.
        if (req.auth?.type !== 'admin' && doc.tipo === 'financeiro') return false
        if (tipo && doc.tipo !== tipo) return false
        if (medicoId && doc.medicoId !== medicoId) return false
        if (pacienteId && doc.pacienteId !== pacienteId) return false
        if (search) {
          const ok = matchesSearch([doc.nome, doc.descricao, doc.medicoNome, doc.pacienteNome], search)
          if (!ok) return false
        }
        if (filtroInicio || filtroFim) {
          const criadoEm = doc.createdAt ? new Date(doc.createdAt) : null
          const criadoNoPeriodo =
            Boolean(criadoEm) &&
            (!filtroInicio || criadoEm!.getTime() >= filtroInicio.getTime()) &&
            (!filtroFim || criadoEm!.getTime() <= filtroFim.getTime())
          const periodoRelatorio = intersectaPeriodo(doc.periodoInicio ?? null, doc.periodoFim ?? null, filtroInicio, filtroFim)
          if (!criadoNoPeriodo && !periodoRelatorio) return false
        }
        return true
      })
      .map((doc) => {
        const dados = (doc.dados ?? {}) as { resumo?: Record<string, unknown> }
        const resumo = ehAdmin(req)
          ? (dados.resumo ?? {})
          : redigirResumoFinanceiro(dados.resumo ?? {})
        return {
          id: doc.id,
          userId: doc.userId,
          nome: doc.nome,
          descricao: doc.descricao ?? null,
          tipo: doc.tipo,
          filtros: doc.filtros ?? {},
          medicoId: doc.medicoId ?? null,
          medicoNome: doc.medicoNome ?? null,
          pacienteId: doc.pacienteId ?? null,
          pacienteNome: doc.pacienteNome ?? null,
          periodoInicio: doc.periodoInicio ? isoDay(doc.periodoInicio) : null,
          periodoFim: doc.periodoFim ? isoDay(doc.periodoFim) : null,
          resumo,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
        }
      })
    return sendData(res, items)
  }

  /** GET /relatorios/:id — relatório salvo completo (com snapshot para visualização/exportação). */
  static async get(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const doc = await tb_relatorios.findOne({ id: str(req.params['relatorioId']), userId }).lean()
    if (!doc) return sendError(res, 404, 'Relatório não encontrado.')
    const admin = ehAdmin(req)
    if (!admin && doc.tipo === 'financeiro') {
      return sendError(res, 403, 'Relatórios financeiros são restritos a administradores.')
    }
    if (!admin) {
      const dados = doc.dados as unknown as RelatorioDados | undefined
      return sendData(res, {
        ...doc,
        resumo: redigirResumoFinanceiro((dados?.resumo ?? {}) as Record<string, unknown>),
        dados: dados ? redigirDadosFinanceiros(dados) : dados,
      })
    }
    return sendData(res, doc)
  }

  /** DELETE /relatorios/:id */
  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const removed = await tb_relatorios.findOneAndDelete({ id: str(req.params['relatorioId']), userId }).lean()
    if (!removed) return sendError(res, 404, 'Relatório não encontrado.')
    return sendData(res, { message: 'Relatório excluído.' })
  }

  /** GET /relatorios/cirurgia/:cirurgiaId — dados completos de uma cirurgia para PDF individual. */
  static async porCirurgia(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const admin = ehAdmin(req)
    const dados = await gerarRelatorio(
      userId,
      { tipo: 'cirurgias', dataInicio: null, dataFim: null, medicoId: null, pacienteId: null },
      { cirurgiaId, incluirFinanceiro: admin },
    )
    if (!dados.dados.cirurgias || dados.dados.cirurgias.length === 0) {
      return sendError(res, 404, 'Cirurgia não encontrada.')
    }
    return sendData(res, dados.dados)
  }

  /** GET /relatorios/opcoes — tipos disponíveis (atalho simples para o front). */
  static async opcoes(req: Request, res: Response): Promise<Response> {
    const tipos = ehAdmin(req)
      ? (RELATORIO_TIPOS as RelatorioTipo[])
      : (RELATORIO_TIPOS.filter((t) => t !== 'financeiro') as RelatorioTipo[])
    return sendData(res, { tipos })
  }
}
