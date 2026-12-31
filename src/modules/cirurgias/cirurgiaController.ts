import type { Request, Response } from 'express'
import tb_cirurgias, {
  SOLICITACAO_STATUS,
  type CaixaItem,
  type EquipamentoItem,
  type EtapaCirurgia,
  type ICirurgia,
  type ProcedimentoItem,
  type SangueItem,
  type SolicitacaoStatus,
} from '../../domain/schemas/tb_cirurgias.ts'
import tb_autorizacoes from '../../domain/schemas/tb_autorizacoes.ts'
import tb_opme from '../../domain/schemas/tb_opme.ts'
import tb_agendamentos from '../../domain/schemas/tb_agendamentos.ts'
import tb_pacientes from '../../domain/schemas/tb_pacientes.ts'
import tb_medicos from '../../domain/schemas/tb_medicos.ts'
import { logEvolucao } from './evolucaoController.ts'
import { buscarBloqueioDoMedico } from '../agenda/bloqueioController.ts'
import {
  authMedicoId,
  authSub,
  authUserId,
  bool,
  num,
  podeVerFinanceiro,
  sendData,
  sendError,
  str,
} from '../../helpers/http.ts'
import { filtroEscopoMedico, ehMedico } from '../../helpers/escopo.ts'
import {
  PRAZO_CONVENIO_DIAS_UTEIS,
  PRAZO_HOSPITAL_DIAS_UTEIS,
  addBusinessDays,
  calcularAtrasos,
  isoDateOnly,
  parseDateOnly,
  prazosParaResposta,
  todayDateOnly,
} from '../../helpers/prazos.ts'

const ETAPAS: EtapaCirurgia[] = ['solicitacao', 'autorizacao', 'opme', 'agendada', 'realizada', 'faturamento']

const SOLICITACAO_ROTULO: Record<SolicitacaoStatus, string> = {
  pendente: 'Pendente',
  em_analise: 'Em análise',
  aguard_doc: 'Aguard. docs',
  autorizada: 'Autorizada',
  docs_enviados: 'Docs enviados',
  docs_recebidos: 'Docs recebidos',
  realizada: 'Realizada',
  faturada: 'Faturada',
  negada: 'Negada',
  cancelada: 'Cancelada',
}

const TEXT_FORM_FIELDS = [
  'duracao',
  'bloco',
  'tecnica',
  'regiao',
  'observacoesMedico',
  'regime',
  'diarias',
  'procedencia',
  'codigoAtendimento',
  'acomodacao',
  'classificacaoGestacional',
  'idadeGestacional',
  'indicacaoClinica',
] as const

type OpmeInput = { item: string; descricao: string | null; quantidade: number; fornecedor: string | null }

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseHora(value: unknown): string | null {
  const raw = str(value)
  if (!raw) return null
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw)
  if (!match) return raw
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return raw
  return `${String(hour).padStart(2, '0')}:${match[2]}`
}

function parseQty(value: unknown): number {
  const parsed = num(value)
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  return Math.floor(parsed)
}

function parseProcedimentos(value: unknown): ProcedimentoItem[] {
  if (!Array.isArray(value)) return []
  const items: ProcedimentoItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const obj = raw as Record<string, unknown>
    const nome = str(obj['nome'])
    if (nome.length < 2) continue
    items.push({
      nome,
      particular: bool(obj['particular']),
      lateralidade: str(obj['lateralidade']) ?? '',
      quantidade: parseQty(obj['quantidade']),
    })
  }
  return items
}

function parseEquipamentos(value: unknown): EquipamentoItem[] {
  if (!Array.isArray(value)) return []
  const items: EquipamentoItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const obj = raw as Record<string, unknown>
    const equipamento = str(obj['equipamento'])
    const observacoes = str(obj['observacoes'])
    if (!equipamento && !observacoes) continue
    items.push({ equipamento, observacoes, quantidade: parseQty(obj['quantidade']) })
  }
  return items
}

function parseSangue(value: unknown): SangueItem[] {
  if (!Array.isArray(value)) return []
  const items: SangueItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const obj = raw as Record<string, unknown>
    const item = str(obj['item'])
    if (!item) continue
    items.push({ item, quantidade: parseQty(obj['quantidade']) })
  }
  return items
}

function parseCaixas(value: unknown): CaixaItem[] {
  if (!Array.isArray(value)) return []
  const items: CaixaItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const obj = raw as Record<string, unknown>
    const caixa = str(obj['caixa'])
    const observacoes = str(obj['observacoes'])
    if (!caixa && !observacoes) continue
    items.push({ caixa, observacoes, quantidade: parseQty(obj['quantidade']) })
  }
  return items
}

function parseOpme(value: unknown): OpmeInput[] {
  if (!Array.isArray(value)) return []
  const items: OpmeInput[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const obj = raw as Record<string, unknown>
    const item = str(obj['item'])
    if (!item) continue
    items.push({
      item,
      descricao: str(obj['descricao']) || null,
      quantidade: parseQty(obj['quantidade']),
      fornecedor: str(obj['fornecedor']) || null,
    })
  }
  return items
}

/** Campos do formulário de Solicitação de cirurgia presentes no body. */
function formPatchFromBody(body: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  if (body['horaPrevista'] !== undefined) patch['horaPrevista'] = parseHora(body['horaPrevista'])
  for (const key of TEXT_FORM_FIELDS) {
    if (body[key] !== undefined) patch[key] = str(body[key]) || null
  }
  // Três estados: true/false = respondido; null = ainda não respondido.
  if (body['alergicoLatex'] !== undefined) {
    patch['alergicoLatex'] = typeof body['alergicoLatex'] === 'boolean' ? body['alergicoLatex'] : null
  }
  if (body['necessidadesEspeciais'] !== undefined) {
    patch['necessidadesEspeciais'] =
      typeof body['necessidadesEspeciais'] === 'boolean' ? body['necessidadesEspeciais'] : null
  }
  if (body['liminar'] !== undefined) patch['liminar'] = bool(body['liminar'])
  if (body['parcial'] !== undefined) patch['parcial'] = bool(body['parcial'])
  if (body['rascunho'] !== undefined) patch['rascunho'] = bool(body['rascunho'])
  if (body['procedimentos'] !== undefined) {
    const procedimentos = parseProcedimentos(body['procedimentos'])
    patch['procedimentos'] = procedimentos
    const primeiro = procedimentos[0]
    if (primeiro) patch['procedimento'] = primeiro.nome
  }
  if (body['equipamentos'] !== undefined) patch['equipamentos'] = parseEquipamentos(body['equipamentos'])
  if (body['sangue'] !== undefined) patch['sangue'] = parseSangue(body['sangue'])
  if (body['caixas'] !== undefined) patch['caixas'] = parseCaixas(body['caixas'])
  return patch
}

/**
 * Obrigatórios do envio definitivo (imagem 3): apenas Hospital, Nome completo,
 * Sexo, Dt. nascimento, Convênio e Celular (ou telefone). O restante é opcional.
 */
async function validarEnvioCompleto(
  tenantId: string,
  pacienteId: string,
  merged: Record<string, unknown>,
): Promise<string | null> {
  if (!str(merged['hospital'])) return 'Informe o hospital (unidade hospitalar).'
  const paciente = await tb_pacientes.findOne({ id: pacienteId, userId: tenantId }).lean()
  if (!paciente) return 'Paciente não encontrado.'
  if (!str(paciente.nome)) return 'Informe o nome completo do paciente.'
  if (!paciente.sexo) return 'Informe o sexo do paciente.'
  if (!paciente.dataNascimento) return 'Informe a data de nascimento do paciente.'
  if (!paciente.convenio) return 'Informe o convênio do paciente.'
  if (!(paciente.celular || paciente.telefone)) return 'Informe o celular (ou telefone) do paciente.'
  return null
}

/** Sincroniza os itens OPME da cirurgia preservando o status dos itens inalterados. */
async function sincronizarOpme(userId: string, cirurgiaId: string, items: OpmeInput[]): Promise<void> {
  const existing = await tb_opme.find({ userId, cirurgiaId }).lean()
  const keyOf = (item: string, fornecedor: string | null, quantidade: number) =>
    `${item.toLowerCase()}|${(fornecedor ?? '').toLowerCase()}|${quantidade}`
  const wanted = new Map<string, OpmeInput>()
  for (const item of items) wanted.set(keyOf(item.item, item.fornecedor, item.quantidade), item)
  const used = new Set<string>()
  for (const row of existing) {
    const key = keyOf(row.item, row.fornecedor ?? null, row.quantidade)
    const match = wanted.get(key)
    if (match && !used.has(key)) {
      used.add(key)
      if ((row.descricao ?? null) !== match.descricao) {
        await tb_opme.updateOne({ id: row.id, userId }, { $set: { descricao: match.descricao } })
      }
      continue
    }
    await tb_opme.deleteOne({ id: row.id, userId })
  }
  for (const [key, item] of wanted) {
    if (used.has(key)) continue
    await tb_opme.create({
      userId,
      cirurgiaId,
      item: item.item,
      descricao: item.descricao,
      fornecedor: item.fornecedor,
      quantidade: item.quantidade,
      status: 'solicitado',
    })
  }
}

function sanitizeForAuth<T extends Record<string, unknown>>(cirurgia: T, req: Request): T {
  const base = podeVerFinanceiro(req) ? cirurgia : { ...cirurgia, repasse: null }
  return prazosParaResposta(base) as unknown as T
}

async function mensagemBloqueio(
  userId: string,
  medicoId: string,
  data: Date,
): Promise<string | null> {
  const bloqueio = await buscarBloqueioDoMedico(userId, medicoId, data)
  if (!bloqueio) return null
  const medico = await tb_medicos.findOne({ id: medicoId, userId }).select({ nome: 1 }).lean()
  const motivo = typeof bloqueio['motivo'] === 'string' && bloqueio['motivo'] ? ` Motivo: ${bloqueio['motivo']}.` : ''
  return `Agenda bloqueada para ${medico?.nome ?? 'o médico'} nesta data. Escolha outra data.${motivo}`
}

interface PrazosPayload {
  dataEntrada: Date | null
  vencimentoHospital: Date | null
  vencimentoConvenio: Date | null
}

/**
 * Calcula data de envio e vencimentos:
 * - data de envio automática (hoje) quando a solicitação sai de rascunho sem data;
 * - vencimentos = +7 e +21 dias úteis, recalculados quando a data de envio muda;
 * - vencimentos enviados manualmente são respeitados; não podem ser anteriores à data de envio.
 */
function resolverPrazos(
  existing: {
    dataEntrada?: Date | string | null
    vencimentoHospital?: Date | string | null
    vencimentoConvenio?: Date | string | null
    rascunho?: boolean | null
  } | null,
  body: Record<string, unknown>,
  rascunhoFinal: boolean,
): { ok: true; prazos: PrazosPayload } | { ok: false; message: string } {
  const existingEntrada = existing?.dataEntrada ? parseDateOnly(
    existing.dataEntrada instanceof Date ? existing.dataEntrada.toISOString() : existing.dataEntrada,
  ) : null
  const existingHosp = existing?.vencimentoHospital ? parseDateOnly(
    existing.vencimentoHospital instanceof Date ? existing.vencimentoHospital.toISOString() : existing.vencimentoHospital,
  ) : null
  const existingConv = existing?.vencimentoConvenio ? parseDateOnly(
    existing.vencimentoConvenio instanceof Date ? existing.vencimentoConvenio.toISOString() : existing.vencimentoConvenio,
  ) : null

  const temEntradaBody = body['dataEntrada'] !== undefined
  let dataEntrada = existingEntrada
  if (temEntradaBody) {
    dataEntrada = parseDateOnly(body['dataEntrada'])
    if (str(body['dataEntrada']) && !dataEntrada) return { ok: false, message: 'Data de envio inválida.' }
  }
  if (!dataEntrada && !rascunhoFinal) {
    dataEntrada = todayDateOnly()
  }

  const entradaMudou = temEntradaBody && (dataEntrada?.getTime() ?? null) !== (existingEntrada?.getTime() ?? null)

  let vencimentoHospital = existingHosp
  if (body['vencimentoHospital'] !== undefined) {
    vencimentoHospital = parseDateOnly(body['vencimentoHospital'])
    if (str(body['vencimentoHospital']) && !vencimentoHospital) {
      return { ok: false, message: 'Data de vencimento do hospital inválida.' }
    }
  }
  let vencimentoConvenio = existingConv
  if (body['vencimentoConvenio'] !== undefined) {
    vencimentoConvenio = parseDateOnly(body['vencimentoConvenio'])
    if (str(body['vencimentoConvenio']) && !vencimentoConvenio) {
      return { ok: false, message: 'Data de vencimento do convênio inválida.' }
    }
  }

  const hospManual = body['vencimentoHospital'] !== undefined && vencimentoHospital !== null
  const convManual = body['vencimentoConvenio'] !== undefined && vencimentoConvenio !== null

  if (dataEntrada) {
    if (!vencimentoHospital || (entradaMudou && !hospManual)) {
      vencimentoHospital = addBusinessDays(dataEntrada, PRAZO_HOSPITAL_DIAS_UTEIS)
    }
    if (!vencimentoConvenio || (entradaMudou && !convManual)) {
      vencimentoConvenio = addBusinessDays(dataEntrada, PRAZO_CONVENIO_DIAS_UTEIS)
    }
  } else {
    // Sem data de envio (rascunho): mantém apenas vencimentos explícitos.
    if (body['vencimentoHospital'] !== undefined) vencimentoHospital = vencimentoHospital
    if (body['vencimentoConvenio'] !== undefined) vencimentoConvenio = vencimentoConvenio
  }

  if (dataEntrada) {
    if (vencimentoHospital && vencimentoHospital.getTime() < dataEntrada.getTime()) {
      return { ok: false, message: 'O vencimento do hospital não pode ser anterior à data de envio.' }
    }
    if (vencimentoConvenio && vencimentoConvenio.getTime() < dataEntrada.getTime()) {
      return { ok: false, message: 'O vencimento do convênio não pode ser anterior à data de envio.' }
    }
  }

  return { ok: true, prazos: { dataEntrada, vencimentoHospital, vencimentoConvenio } }
}

/** Paciente visível para o usuário: médico só enxerga os próprios (ou das suas cirurgias). */
async function pacienteNoEscopo(req: Request, tenantId: string, pacienteId: string): Promise<boolean> {
  const paciente = await tb_pacientes.findOne({ id: pacienteId, userId: tenantId }).select({ id: 1, medicoId: 1 }).lean()
  if (!paciente) return false
  const medicoId = authMedicoId(req)
  if (medicoId === null) return true
  if (paciente.medicoId === medicoId) return true
  const vinculado = await tb_cirurgias.exists({ userId: tenantId, medicoId, pacienteId })
  return Boolean(vinculado)
}

/** Médico visível para o usuário: papel médico só usa o próprio cadastro. */
async function resolverMedicoId(req: Request, tenantId: string, medicoIdRaw: string): Promise<{ ok: true; medicoId: string } | { ok: false; message: string }> {
  const ownMedicoId = authMedicoId(req)
  if (ownMedicoId !== null) return { ok: true, medicoId: ownMedicoId }
  if (!medicoIdRaw) return { ok: true, medicoId: '' }
  const medico = await tb_medicos.exists({ id: medicoIdRaw, userId: tenantId })
  if (!medico) return { ok: false, message: 'Médico não encontrado.' }
  return { ok: true, medicoId: medicoIdRaw }
}

export default class CirurgiaController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const filter: Record<string, unknown> = { userId, ...filtroEscopoMedico(req) }
    const etapa = str(req.query['etapa'])
    const status = str(req.query['status'])
    const medicoId = str(req.query['medicoId'])
    const pacienteId = str(req.query['pacienteId'])
    if (etapa) filter['etapa'] = etapa
    if (status) filter['status'] = status
    // O escopo do médico é obrigatório e não pode ser sobrescrito por query string.
    if (medicoId && authMedicoId(req) === null) filter['medicoId'] = medicoId
    if (pacienteId) filter['pacienteId'] = pacienteId
    // Aceita ?flag=1 (padrão das telas) e ?flag=true.
    const flag = (value: unknown): boolean => str(value) === '1' || bool(value)
    const filtroLiminar = flag(req.query['liminar'])
    const filtroParcial = flag(req.query['parcial'])
    const filtroAtrasoHospital = flag(req.query['atrasoHospital'])
    const filtroAtrasoConvenio = flag(req.query['atrasoConvenio'])
    if (filtroLiminar) filter['liminar'] = true
    if (filtroParcial) filter['parcial'] = true
    if (filtroAtrasoHospital) filter['vencimentoHospital'] = { $lt: todayDateOnly(), $ne: null }
    if (filtroAtrasoConvenio) filter['vencimentoConvenio'] = { $lt: todayDateOnly(), $ne: null }

    const cirurgias = await tb_cirurgias.find(filter).sort({ dataPrevista: 1, createdAt: -1 }).limit(1000).lean()
    let mapped = cirurgias.map((c) => sanitizeForAuth(c as unknown as Record<string, unknown>, req))
    // Filtros de atraso consideram também o status (não bastam para finalizadas).
    if (filtroAtrasoHospital) {
      mapped = mapped.filter((c) => calcularAtrasos(c).atrasoHospital)
    }
    if (filtroAtrasoConvenio) {
      mapped = mapped.filter((c) => calcularAtrasos(c).atrasoConvenio)
    }
    return sendData(res, mapped)
  }

  /** GET /cirurgias/sugestoes — valores já usados pelo usuário para autocompletar o formulário. */
  static async sugestoes(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const escopo = filtroEscopoMedico(req)
    const medicoId = authMedicoId(req)
    // Rascunhos não alimentam o histórico de sugestões (evita "Rascunho"/dados incompletos).
    const [cirurgias, opme, pacientes, medicos] = await Promise.all([
      tb_cirurgias
        .find({ userId, ...escopo, rascunho: { $ne: true } })
        .select({ id: 1, hospital: 1, procedimento: 1, tecnica: 1, regiao: 1, bloco: 1, procedimentos: 1, updatedAt: 1 })
        .sort({ updatedAt: -1 })
        .limit(1000)
        .lean(),
      tb_opme
        .find({ userId })
        .select({ cirurgiaId: 1, item: 1, fornecedor: 1, descricao: 1, updatedAt: 1 })
        .sort({ updatedAt: -1 })
        .limit(1000)
        .lean(),
      tb_pacientes
        .find({
          userId,
          ...(medicoId !== null
            ? {
                $or: [
                  { medicoId },
                  {
                    id: {
                      $in: await tb_cirurgias.find({ userId, medicoId }).distinct('pacienteId'),
                    },
                  },
                ],
              }
            : {}),
        })
        .select({ convenio: 1, plano: 1, updatedAt: 1 })
        .sort({ updatedAt: -1 })
        .limit(1000)
        .lean(),
      tb_medicos
        .find({ userId, ...(medicoId !== null ? { id: medicoId } : {}) })
        .select({ id: 1, nome: 1, crm: 1, uf: 1, especialidade: 1 })
        .sort({ nome: 1 })
        .limit(1000)
        .lean(),
    ])
    const uniq = (values: Array<string | null | undefined>): string[] => {
      const seen = new Set<string>()
      const out: string[] = []
      for (const value of values) {
        const clean = (value ?? '').trim()
        if (!clean) continue
        const key = clean.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(clean)
      }
      return out
    }
    const procedimentos = cirurgias.flatMap((c) => [
      c.procedimento,
      ...(c.procedimentos ?? []).map((p) => p.nome),
    ])
    const cirurgiaIdsValidas = new Set(cirurgias.map((c) => String(c.id)))
    const opmeValido = opme.filter((o) => o.cirurgiaId && cirurgiaIdsValidas.has(String(o.cirurgiaId)))
    return sendData(res, {
      hospitais: uniq(cirurgias.map((c) => c.hospital)),
      procedimentos: uniq(procedimentos).filter((p) => p.toLowerCase() !== 'rascunho'),
      tecnicas: uniq(cirurgias.map((c) => c.tecnica)),
      regioes: uniq(cirurgias.map((c) => c.regiao)),
      blocos: uniq(cirurgias.map((c) => c.bloco)),
      materiais: uniq(opmeValido.map((o) => o.item)),
      fornecedores: uniq(opmeValido.map((o) => o.fornecedor)),
      convenios: uniq(pacientes.map((p) => p.convenio)),
      planos: uniq(pacientes.map((p) => p.plano)),
      medicos: medicos.map((m) => ({
        id: m.id,
        nome: m.nome,
        crm: m.crm ?? null,
        uf: m.uf ?? null,
        especialidade: m.especialidade ?? null,
      })),
      status: SOLICITACAO_STATUS,
      statusOpcoes: SOLICITACAO_STATUS.map((codigo) => ({ codigo, rotulo: SOLICITACAO_ROTULO[codigo] })),
    })
  }

  /** GET /cirurgias/:cirurgiaId — dados completos de uma cirurgia do usuário. */
  static async get(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const cirurgia = await tb_cirurgias
      .findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) })
      .lean()
    if (!cirurgia) return sendError(res, 404, 'Cirurgia não encontrada.')
    return sendData(res, sanitizeForAuth(cirurgia as unknown as Record<string, unknown>, req))
  }

  static async pipeline(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const counts = await tb_cirurgias.aggregate([
      // Rascunhos não entram no pipeline (mesma regra de solicitações/resumo).
      { $match: { userId, ...filtroEscopoMedico(req), status: 'ativa', rascunho: { $ne: true } } },
      { $group: { _id: '$etapa', total: { $sum: 1 } } },
    ])
    const byEtapa: Record<string, number> = Object.fromEntries(ETAPAS.map((e) => [e, 0]))
    for (const row of counts as Array<{ _id: string; total: number }>) byEtapa[row._id] = row.total
    return sendData(res, { etapas: ETAPAS, totais: byEtapa })
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const body = (req.body ?? {}) as Record<string, unknown>
    const pacienteId = str(body['pacienteId'])
    const formPatch = formPatchFromBody(body)
    const solicitanteMedico = ehMedico(req)
    if (solicitanteMedico) {
      // Liminar/Parcial são campos administrativos: o médico não os define.
      delete formPatch['liminar']
      delete formPatch['parcial']
    }
    const rascunho = bool(formPatch['rascunho'] ?? body['rascunho'], false)

    if (!pacienteId) return sendError(res, 400, 'Informe o paciente.')
    const pacienteOk = await pacienteNoEscopo(req, userId, pacienteId)
    if (!pacienteOk) return sendError(res, 400, 'Paciente não encontrado.')

    const medicoRes = await resolverMedicoId(req, userId, str(body['medicoId']))
    if (!medicoRes.ok) return sendError(res, 400, medicoRes.message)
    const medicoId = medicoRes.medicoId

    const procedimento =
      str(formPatch['procedimento']) ||
      str(body['procedimento']) ||
      (!rascunho ? str(body['tecnica']) : '') ||
      ''

    const envioRaw = str(body['envio'])
    const envio: 'plataforma' | 'email' | null =
      envioRaw === 'plataforma' || envioRaw === 'email' ? envioRaw : null
    const dataPrevista = parseDate(body['dataPrevista'])
    if (dataPrevista && medicoId) {
      const bloqueio = await mensagemBloqueio(userId, medicoId, dataPrevista)
      if (bloqueio) return sendError(res, 409, bloqueio, { code: 'AGENDA_BLOQUEADA' })
    }
    const solicitacaoRaw = str(body['solicitacao'])
    const solicitacao: SolicitacaoStatus =
      solicitanteMedico
        ? 'pendente'
        : SOLICITACAO_STATUS.includes(solicitacaoRaw as SolicitacaoStatus)
          ? (solicitacaoRaw as SolicitacaoStatus)
          : 'pendente'

    const prazosRes = resolverPrazos(
      null,
      solicitanteMedico ? { rascunho: body['rascunho'] } : body,
      rascunho,
    )
    if (!prazosRes.ok) return sendError(res, 400, prazosRes.message)

    const payload: Record<string, unknown> = {
      userId,
      pacienteId,
      medicoId,
      procedimento,
      hospital: str(body['hospital']) || null,
      dataPrevista,
      etapa: 'solicitacao',
      status: 'ativa',
      solicitacao,
      tipo: str(body['tipo']) === 'urgencia' ? 'urgencia' : 'eletiva',
      cobranca: 'pendente',
      // Campos administrativos: médico sempre cria como pendente e sem guia/validade/envio.
      guia: solicitanteMedico ? null : str(body['guia']) || null,
      validadeAut: solicitanteMedico ? null : parseDate(body['validadeAut']),
      envio: solicitanteMedico ? null : envio,
      repasse: podeVerFinanceiro(req) ? str(body['repasse']) || null : null,
      observacoes: str(body['observacoes']) || null,
      temOpme: solicitanteMedico ? false : bool(body['temOpme']),
      ...formPatch,
      rascunho,
      ...prazosRes.prazos,
    }
    if (bool(body['validarCompleto']) && !rascunho) {
      const erro = await validarEnvioCompleto(userId, pacienteId, payload)
      if (erro) return sendError(res, 400, erro)
    }
    const created = await tb_cirurgias.create(payload)
    const opmeItems = parseOpme(body['opme'])
    if (opmeItems.length > 0) {
      await sincronizarOpme(userId, created.id, opmeItems)
      if (!created.temOpme) {
        created.temOpme = true
        await created.save()
      }
    }
    await logEvolucao(
      userId,
      created.id,
      rascunho ? 'Rascunho de solicitação salvo.' : 'Solicitação criada.',
      authSub(req),
    )
    return sendData(res, sanitizeForAuth(created.toObject() as unknown as Record<string, unknown>, req), 201)
  }

  static async advance(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const etapa = str(req.body?.['etapa']) as EtapaCirurgia
    if (!ETAPAS.includes(etapa)) return sendError(res, 400, 'Etapa inválida.')
    const updated = await tb_cirurgias
      .findOneAndUpdate({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) }, { $set: { etapa } }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Cirurgia não encontrada.')
    await logEvolucao(userId, cirurgiaId, `Etapa movida para ${etapa}.`, authSub(req))
    return sendData(res, sanitizeForAuth(updated as unknown as Record<string, unknown>, req))
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    const body = (req.body ?? {}) as Record<string, unknown>
    const medicoUsuario = ehMedico(req)
    const existente = await tb_cirurgias
      .findOne({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) })
      .lean()
    if (!existente) return sendError(res, 404, 'Cirurgia não encontrada.')

    const patch: Record<string, unknown> = {}
    for (const key of ['procedimento', 'hospital', 'observacoes'] as const) {
      if (body[key] !== undefined) {
        const value = str(body[key])
        patch[key] = key === 'procedimento' ? value : value || null
      }
    }
    // Campos administrativos/financeiros não são editáveis pelo médico.
    if (!medicoUsuario) {
      for (const key of ['guia', 'motivo'] as const) {
        if (body[key] !== undefined) patch[key] = str(body[key]) || null
      }
      if (podeVerFinanceiro(req) && body['repasse'] !== undefined) {
        patch['repasse'] = str(body['repasse']) || null
      }
    }
    if (!medicoUsuario && body['medicoId'] !== undefined) {
      const medicoRes = await resolverMedicoId(req, userId, str(body['medicoId']))
      if (!medicoRes.ok) return sendError(res, 400, medicoRes.message)
      patch['medicoId'] = medicoRes.medicoId
    }
    if (body['pacienteId'] !== undefined) {
      const pacienteId = str(body['pacienteId'])
      if (!pacienteId) return sendError(res, 400, 'Informe o paciente.')
      const pacienteOk = await pacienteNoEscopo(req, userId, pacienteId)
      if (!pacienteOk) return sendError(res, 400, 'Paciente não encontrado.')
      patch['pacienteId'] = pacienteId
    }
    if (!medicoUsuario && body['solicitacao'] !== undefined) {
      const solicitacao = str(body['solicitacao'])
      if (!SOLICITACAO_STATUS.includes(solicitacao as SolicitacaoStatus)) {
        return sendError(res, 400, 'Status de solicitação inválido.')
      }
      patch['solicitacao'] = solicitacao
    }
    if (!medicoUsuario && body['status'] !== undefined) {
      const status = str(body['status'])
      if (!['ativa', 'concluida', 'cancelada'].includes(status)) {
        return sendError(res, 400, 'Status inválido.')
      }
      patch['status'] = status
    }
    if (!medicoUsuario && body['envio'] !== undefined) {
      const envio = str(body['envio'])
      if (envio && !['plataforma', 'email'].includes(envio)) {
        return sendError(res, 400, 'Envio inválido (plataforma|email).')
      }
      patch['envio'] = envio || null
    }
    if (!medicoUsuario) {
      const tipo = str(body['tipo'])
      if (tipo) {
        if (!['eletiva', 'urgencia'].includes(tipo)) return sendError(res, 400, 'Tipo inválido.')
        patch['tipo'] = tipo
      }
      if (body['temOpme'] !== undefined) {
        patch['temOpme'] = bool(body['temOpme'])
      }
    }
    if (body['dataPrevista'] !== undefined) {
      const dataPrevista = parseDate(body['dataPrevista'])
      if (dataPrevista) {
        const medicoId = String(patch['medicoId'] ?? existente.medicoId ?? '')
        if (medicoId) {
          const bloqueio = await mensagemBloqueio(userId, medicoId, dataPrevista)
          if (bloqueio) return sendError(res, 409, bloqueio, { code: 'AGENDA_BLOQUEADA' })
        }
      }
      patch['dataPrevista'] = dataPrevista
    }
    if (!medicoUsuario && body['validadeAut'] !== undefined) {
      patch['validadeAut'] = parseDate(body['validadeAut'])
    }
    const formPatch = formPatchFromBody(body)
    if (medicoUsuario) {
      // Campos administrativos não são editáveis pelo médico (nem por payload manual).
      delete formPatch['liminar']
      delete formPatch['parcial']
    }
    Object.assign(patch, formPatch)

    // Datas de envio/vencimentos (regra de negócio centralizada).
    // Para o médico, valores manuais de datas/vencimentos enviados no body são ignorados;
    // apenas o preenchimento automático (ex.: sair de rascunho) é calculado.
    const rascunhoFinal =
      patch['rascunho'] !== undefined ? Boolean(patch['rascunho']) : Boolean(existente.rascunho)
    const prazosBody = medicoUsuario ? { rascunho: body['rascunho'] } : body
    const prazosRes = resolverPrazos(existente as unknown as Record<string, unknown>, prazosBody, rascunhoFinal)
    if (!prazosRes.ok) return sendError(res, 400, prazosRes.message)
    if (medicoUsuario) {
      // Só completa datas que ainda não existem; nunca sobrescreve datas já gravadas.
      const existingAny = existente as unknown as Record<string, unknown>
      const prazos: Record<string, unknown> = {}
      if (!existingAny['dataEntrada']) prazos['dataEntrada'] = prazosRes.prazos.dataEntrada
      if (!existingAny['vencimentoHospital']) prazos['vencimentoHospital'] = prazosRes.prazos.vencimentoHospital
      if (!existingAny['vencimentoConvenio']) prazos['vencimentoConvenio'] = prazosRes.prazos.vencimentoConvenio
      Object.assign(patch, prazos)
    } else {
      Object.assign(patch, prazosRes.prazos)
    }

    if (bool(body['validarCompleto']) && patch['rascunho'] !== true) {
      const merged = { ...(existente as unknown as Record<string, unknown>), ...patch }
      const pacienteIdValidar = String(patch['pacienteId'] ?? existente.pacienteId)
      const erro = await validarEnvioCompleto(userId, pacienteIdValidar, merged)
      if (erro) return sendError(res, 400, erro)
    }
    // Não permite deixar "Possui OPME = Não" com itens OPME ainda vinculados.
    // Itens de OPME fazem parte do formulário da cirurgia (inclusive para o médico no próprio caso).
    const opmeItensEnviados = Array.isArray(body['opme']) ? parseOpme(body['opme']) : null
    if (patch['temOpme'] === false) {
      const quantidadeOpme =
        opmeItensEnviados !== null
          ? opmeItensEnviados.length
          : await tb_opme.countDocuments({ userId, cirurgiaId })
      if (quantidadeOpme > 0) {
        return sendError(
          res,
          400,
          'Existem itens de OPME vinculados. Para marcar "Possui OPME" como Não, remova os itens de OPME.',
        )
      }
    }
    const updated = await tb_cirurgias
      .findOneAndUpdate({ id: cirurgiaId, userId, ...filtroEscopoMedico(req) }, { $set: patch }, { new: true })
      .lean()
    if (!updated) return sendError(res, 404, 'Cirurgia não encontrada.')
    if (opmeItensEnviados !== null) {
      await sincronizarOpme(userId, cirurgiaId, opmeItensEnviados)
      if (opmeItensEnviados.length > 0 && !updated.temOpme) {
        await tb_cirurgias.updateOne({ id: cirurgiaId, userId }, { $set: { temOpme: true } })
        updated.temOpme = true
      }
    }
    if (body['temOpme'] !== undefined && !medicoUsuario) {
      await logEvolucao(
        userId,
        cirurgiaId,
        `OPME alterado para ${updated.temOpme ? 'sim' : 'não'}.`,
        authSub(req),
      )
    }
    return sendData(res, sanitizeForAuth(updated as unknown as Record<string, unknown>, req))
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')
    const cirurgiaId = str(req.params['cirurgiaId'])
    // Regra de negócio: cirurgia com autorizações ou agendamentos não pode ser
    // excluída (rastro do fluxo). Os itens OPME fazem parte da própria cirurgia
    // (formulário) e são removidos junto.
    const [autorizacoes, agenda] = await Promise.all([
      tb_autorizacoes.countDocuments({ cirurgiaId, userId }),
      tb_agendamentos.countDocuments({ cirurgiaId, userId }),
    ])
    if (autorizacoes > 0 || agenda > 0) {
      return sendError(
        res,
        409,
        'Cirurgia possui autorizações ou agendamentos vinculados. Remova os vínculos antes de excluir ou cancele a cirurgia.',
      )
    }
    const removed = await tb_cirurgias.findOneAndDelete({ id: cirurgiaId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Cirurgia não encontrada.')
    await tb_opme.deleteMany({ cirurgiaId, userId })
    return sendData(res, { message: 'Cirurgia removida.' })
  }
}

export type { ICirurgia }
export { isoDateOnly }
