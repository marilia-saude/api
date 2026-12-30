import type { Request, Response } from 'express'
import tb_cirurgias, { SOLICITACAO_STATUS, type SolicitacaoStatus } from '../../domain/schemas/tb_cirurgias.ts'
import { logEvolucao } from './evolucaoController.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import tb_autorizacoes from '../../domain/schemas/tb_autorizacoes.ts'
import { authUserId, sendData, sendError, str } from '../../helpers/http.ts'

const ALERTA_DIAS = 120

export type Semaforo = { cor: 'verde' | 'amarelo' | 'vermelho'; motivo: string }

function diasEntre(from: Date, to: Date = new Date()): number {
  return Math.floor((to.getTime() - from.getTime()) / 86_400_000)
}

function alertaValidade(validade: Date | null): string | null {
  if (!validade || Number.isNaN(validade.getTime())) return null
  const dias = diasEntre(new Date(), validade)
  if (dias < 0) return 'Autorização vencida'
  if (dias <= 15) return `Autorização vence em ${dias} dia(s)`
  return null
}

function semaforo(cobranca: string, referencia: Date | null): Semaforo {
  if (cobranca === 'paga') return { cor: 'verde', motivo: 'Cobrança paga' }
  if (!referencia) return { cor: 'amarelo', motivo: 'Sem data de realização' }
  const dias = diasEntre(referencia)
  if (cobranca === 'faturada') return { cor: 'amarelo', motivo: `Faturada há ${dias} dias` }
  if (cobranca === 'glosada') return { cor: 'vermelho', motivo: 'Cobrança glosada' }
  if (dias > ALERTA_DIAS) return { cor: 'vermelho', motivo: `Há ${dias} dias sem faturar (> ${ALERTA_DIAS})` }
  if (dias > 60) return { cor: 'amarelo', motivo: `Há ${dias} dias sem faturar` }
  return { cor: 'verde', motivo: 'No prazo' }
}

interface Enriquecida {
  id: string
  procedimento: string
  hospital: string | null
  dataPrevista: Date | null
  etapa: string
  status: string
  observacoes: string | null
  solicitacao: SolicitacaoStatus
  tipo: string
  dataRealizacao: Date | null
  cobranca: string
  pacienteId: string
  medicoId: string
  pacienteNome: string
  medicoNome: string
  convenio: string | null
  diasNaEtapa: number
  temAutorizacaoPendente: boolean
  guia: string | null
  validadeAut: Date | null
  alertaValidade: string | null
  envio: string | null
  repasse: string | null
  motivo: string | null
  temOpme: boolean
  horaPrevista: string | null
  duracao: string | null
  bloco: string | null
  tecnica: string | null
  regiao: string | null
  observacoesMedico: string | null
  regime: string | null
  diarias: string | null
  procedencia: string | null
  codigoAtendimento: string | null
  acomodacao: string | null
  classificacaoGestacional: string | null
  idadeGestacional: string | null
  alergicoLatex: boolean
  necessidadesEspeciais: boolean
  procedimentos: Array<{ nome: string; particular: boolean; lateralidade: string; quantidade: number }>
  indicacaoClinica: string | null
  equipamentos: Array<{ equipamento: string; observacoes: string; quantidade: number }>
  sangue: Array<{ item: string; quantidade: number }>
  caixas: Array<{ caixa: string; observacoes: string; quantidade: number }>
  rascunho: boolean
  semaforo: Semaforo
  createdAt: Date
  updatedAt: Date
}

function sanitizarParaPapel<T extends Record<string, unknown>>(row: T, req: Request): T {
  if (req.auth?.type === 'admin') return row
  return { ...row, repasse: null }
}

async function enriquecer(
  userId: string,
  rows: Array<Record<string, unknown>>,
  verFinanceiro: boolean,
): Promise<Enriquecida[]> {
  const pacienteIds = [...new Set(rows.map((r) => String(r['pacienteId'])))]
  const medicoIds = [...new Set(rows.map((r) => String(r['medicoId'])))]
  const cirurgiaIds = rows.map((r) => String(r['id']))
  const [pacientes, medicos, pendentes] = await Promise.all([
    tb_pacientes.find({ userId, id: { $in: pacienteIds } }).lean(),
    tb_medicos.find({ userId, id: { $in: medicoIds } }).lean(),
    tb_autorizacoes.find({ userId, cirurgiaId: { $in: cirurgiaIds }, status: 'pendente' }).lean(),
  ])
  const pacienteMap = new Map(pacientes.map((p) => [String(p.id), p]))
  const medicoMap = new Map(medicos.map((m) => [String(m.id), m]))
  const pendenteSet = new Set(pendentes.map((a) => String(a.cirurgiaId)))

  return rows.map((r) => {
    const paciente = pacienteMap.get(String(r['pacienteId'])) as { nome?: string; convenio?: string | null } | undefined
    const medico = medicoMap.get(String(r['medicoId'])) as { nome?: string } | undefined
    const updatedAt = new Date(String(r['updatedAt'] ?? r['createdAt'] ?? Date.now()))
    const dataRealizacao = r['dataRealizacao'] ? new Date(String(r['dataRealizacao'])) : null
    const cobranca = String(r['cobranca'] ?? 'pendente')
    return {
      id: String(r['id']),
      procedimento: String(r['procedimento'] ?? ''),
      hospital: (r['hospital'] as string | null) ?? null,
      dataPrevista: r['dataPrevista'] ? new Date(String(r['dataPrevista'])) : null,
      etapa: String(r['etapa'] ?? ''),
      status: String(r['status'] ?? ''),
      observacoes: (r['observacoes'] as string | null) ?? null,
      solicitacao: (r['solicitacao'] as SolicitacaoStatus | undefined) ?? 'pendente',
      tipo: String(r['tipo'] ?? 'eletiva'),
      dataRealizacao,
      cobranca,
      pacienteId: String(r['pacienteId']),
      medicoId: String(r['medicoId']),
      pacienteNome: paciente?.nome ?? '—',
      medicoNome: medico?.nome ?? '—',
      convenio: paciente?.convenio ?? null,
      diasNaEtapa: diasEntre(updatedAt),
      temAutorizacaoPendente: pendenteSet.has(String(r['id'])),
      guia: (r['guia'] as string | null) ?? null,
      validadeAut: r['validadeAut'] ? new Date(String(r['validadeAut'])) : null,
      alertaValidade: alertaValidade(r['validadeAut'] ? new Date(String(r['validadeAut'])) : null),
      envio: (r['envio'] as string | null) ?? null,
      repasse: verFinanceiro ? ((r['repasse'] as string | null) ?? null) : null,
      motivo: (r['motivo'] as string | null) ?? null,
      temOpme: Boolean(r['temOpme']),
      horaPrevista: (r['horaPrevista'] as string | null) ?? null,
      duracao: (r['duracao'] as string | null) ?? null,
      bloco: (r['bloco'] as string | null) ?? null,
      tecnica: (r['tecnica'] as string | null) ?? null,
      regiao: (r['regiao'] as string | null) ?? null,
      observacoesMedico: (r['observacoesMedico'] as string | null) ?? null,
      regime: (r['regime'] as string | null) ?? null,
      diarias: (r['diarias'] as string | null) ?? null,
      procedencia: (r['procedencia'] as string | null) ?? null,
      codigoAtendimento: (r['codigoAtendimento'] as string | null) ?? null,
      acomodacao: (r['acomodacao'] as string | null) ?? null,
      classificacaoGestacional: (r['classificacaoGestacional'] as string | null) ?? null,
      idadeGestacional: (r['idadeGestacional'] as string | null) ?? null,
      alergicoLatex: Boolean(r['alergicoLatex']),
      necessidadesEspeciais: Boolean(r['necessidadesEspeciais']),
      procedimentos: Array.isArray(r['procedimentos']) ? r['procedimentos'] : [],
      indicacaoClinica: (r['indicacaoClinica'] as string | null) ?? null,
      equipamentos: Array.isArray(r['equipamentos']) ? r['equipamentos'] : [],
      sangue: Array.isArray(r['sangue']) ? r['sangue'] : [],
      caixas: Array.isArray(r['caixas']) ? r['caixas'] : [],
      rascunho: Boolean(r['rascunho']),
      semaforo: semaforo(cobranca, dataRealizacao),
      createdAt: new Date(String(r['createdAt'] ?? Date.now())),
      updatedAt,
    }
  })
}

function baseFilter(userId: string, req: Request): Record<string, unknown> {
  const filter: Record<string, unknown> = { userId, status: { $ne: 'cancelada' } }
  const medicoId = str(req.query['medicoId'])
  const hospital = str(req.query['hospital'])
  if (medicoId) filter['medicoId'] = medicoId
  if (hospital) filter['hospital'] = hospital
  return filter
}

export default class SolicitacaoController {
  /** GET /cirurgias/solicitacoes — hub operacional com busca e filtros. */
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const filter = baseFilter(userId, req)
    const solicitacao = str(req.query['solicitacao'])
    if (solicitacao) {
      if (!SOLICITACAO_STATUS.includes(solicitacao as SolicitacaoStatus)) {
        return sendError(res, 400, 'Status de solicitação inválido.')
      }
      filter['solicitacao'] = solicitacao
    }

    const rows = (await tb_cirurgias
      .find(filter)
      .sort({ updatedAt: -1 })
      .limit(1000)
      .lean()) as unknown as Array<Record<string, unknown>>

    let items = await enriquecer(userId, rows, req.auth?.type === 'admin')

    const convenio = str(req.query['convenio']).toLowerCase()
    if (convenio) {
      items = items.filter((i) => (i.convenio ?? '').toLowerCase().includes(convenio))
    }
    const search = str(req.query['search']).toLowerCase()
    if (search) {
      items = items.filter((i) =>
        [i.pacienteNome, i.procedimento, i.convenio ?? '', i.hospital ?? '', i.medicoNome]
          .join(' ')
          .toLowerCase()
          .includes(search),
      )
    }
    return sendData(res, items)
  }

  /** GET /cirurgias/solicitacoes/resumo — contadores por status. */
  static async resumo(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const counts = await tb_cirurgias.aggregate([
      { $match: { userId, status: { $ne: 'cancelada' }, rascunho: { $ne: true } } },
      { $group: { _id: '$solicitacao', total: { $sum: 1 } } },
    ])
    const canceladas = await tb_cirurgias.countDocuments({
      userId,
      rascunho: { $ne: true },
      $or: [{ status: 'cancelada' }, { solicitacao: 'cancelada' }],
    })
    const totais: Record<string, number> = Object.fromEntries(SOLICITACAO_STATUS.map((s) => [s, 0]))
    let total = 0
    for (const row of counts as Array<{ _id: string; total: number }>) {
      if (row._id in totais) {
        totais[row._id] = row.total
        total += row.total
      }
    }
    totais['cancelada'] = (totais['cancelada'] ?? 0) + canceladas
    total += canceladas

    // Alerta de validade: autorizações vencendo em 15 dias ou vencidas,
    // em solicitações ainda não realizadas/faturadas/canceladas.
    const limiteValidade = new Date()
    limiteValidade.setDate(limiteValidade.getDate() + 15)
    const validadesVencendo = await tb_cirurgias.countDocuments({
      userId,
      status: 'ativa',
      solicitacao: { $nin: ['realizada', 'faturada', 'cancelada'] },
      validadeAut: { $ne: null, $lte: limiteValidade },
    })
    return sendData(res, { totais, total, validadesVencendo })
  }

  /**
   * PATCH /cirurgias/:id/solicitacao — move o workflow do secretariado.
   * Sincroniza a etapa operacional nas transições-chave (realizada/faturada/cancelada/negada).
   */
  static async avancar(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const solicitacao = str(req.body?.['solicitacao']) as SolicitacaoStatus
    if (!SOLICITACAO_STATUS.includes(solicitacao)) {
      return sendError(res, 400, 'Status de solicitação inválido.')
    }
    // assistent não acessa Realizadas/Faturamento; a regra fica na API (fonte da verdade).
    if (req.auth?.type === 'assistent' && (solicitacao === 'realizada' || solicitacao === 'faturada')) {
      return sendError(res, 403, 'Seu perfil não pode marcar solicitações como realizadas ou faturadas.')
    }

    const patch: Record<string, unknown> = { solicitacao }
    if (solicitacao === 'realizada') {
      patch['etapa'] = 'realizada'
      patch['dataRealizacao'] = new Date()
    } else if (solicitacao === 'faturada') {
      patch['etapa'] = 'faturamento'
    } else if (solicitacao === 'cancelada') {
      patch['status'] = 'cancelada'
    } else if (solicitacao === 'negada') {
      patch['etapa'] = 'autorizacao'
    }

    const updated = await tb_cirurgias.findOneAndUpdate({ id: cirurgiaId, userId }, { $set: patch }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Cirurgia não encontrada.')
    await logEvolucao(userId, cirurgiaId, `Solicitação movida para ${solicitacao}.`)
    return sendData(res, sanitizarParaPapel(updated as unknown as Record<string, unknown>, req))
  }

  /** PATCH /cirurgias/:id/cobranca — atualiza cobrança (pendente|faturada|paga|glosada). */
  static async cobranca(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const cobranca = str(req.body?.['cobranca'])
    if (!['pendente', 'faturada', 'paga', 'glosada'].includes(cobranca)) {
      return sendError(res, 400, 'Cobrança inválida.')
    }
    const updated = await tb_cirurgias.findOneAndUpdate({ id: cirurgiaId, userId }, { $set: { cobranca } }, { new: true }).lean()
    if (!updated) return sendError(res, 404, 'Cirurgia não encontrada.')
    await logEvolucao(userId, cirurgiaId, `Cobrança alterada para ${cobranca}.`)
    return sendData(res, sanitizarParaPapel(updated as unknown as Record<string, unknown>, req))
  }

  /** GET /cirurgias/realizadas — pós-operatório (realizada + faturada). */
  static async realizadas(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const filter = baseFilter(userId, req)
    filter['solicitacao'] = { $in: ['realizada', 'faturada'] }
    const cobranca = str(req.query['cobranca'])
    if (cobranca) filter['cobranca'] = cobranca
    const apenasAlertas = str(req.query['alertas']) === '1'

    const rows = (await tb_cirurgias
      .find(filter)
      .sort({ dataRealizacao: -1, updatedAt: -1 })
      .limit(1000)
      .lean()) as unknown as Array<Record<string, unknown>>

    let items = await enriquecer(userId, rows, req.auth?.type === 'admin')
    if (apenasAlertas) {
      const limite = new Date()
      limite.setDate(limite.getDate() - ALERTA_DIAS)
      items = items.filter(
        (i) => i.semaforo.cor === 'vermelho' || (i.dataRealizacao && i.dataRealizacao < limite && i.cobranca !== 'paga'),
      )
    }

    const convenio = str(req.query['convenio']).toLowerCase()
    if (convenio) items = items.filter((i) => (i.convenio ?? '').toLowerCase().includes(convenio))
    const search = str(req.query['search']).toLowerCase()
    if (search) {
      items = items.filter((i) =>
        [i.pacienteNome, i.procedimento, i.convenio ?? '', i.hospital ?? '', i.medicoNome]
          .join(' ')
          .toLowerCase()
          .includes(search),
      )
    }
    return sendData(res, items)
  }

  /** GET /cirurgias/realizadas/resumo — total, realizadas, faturadas, pagas, glosadas, alertas. */
  static async resumoRealizadas(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const rows = (await tb_cirurgias
      .find({ userId, status: { $ne: 'cancelada' }, solicitacao: { $in: ['realizada', 'faturada'] } })
      .lean()) as unknown as Array<Record<string, unknown>>

    const limite = new Date()
    limite.setDate(limite.getDate() - ALERTA_DIAS)
    let realizadas = 0
    let faturadas = 0
    let pagas = 0
    let glosadas = 0
    let alertas = 0
    for (const r of rows) {
      const sol = String(r['solicitacao'] ?? '')
      const cob = String(r['cobranca'] ?? 'pendente')
      if (sol === 'realizada') realizadas += 1
      if (sol === 'faturada' || cob === 'faturada') faturadas += 1
      if (cob === 'paga') pagas += 1
      if (cob === 'glosada') glosadas += 1
      const ref = r['dataRealizacao'] ? new Date(String(r['dataRealizacao'])) : null
      if (cob !== 'paga' && ref && ref < limite) alertas += 1
    }
    return sendData(res, { total: rows.length, realizadas, faturadas, pagas, glosadas, alertas })
  }
}
