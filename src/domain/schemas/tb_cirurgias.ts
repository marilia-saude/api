import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export type EtapaCirurgia =
  | 'solicitacao'
  | 'autorizacao'
  | 'opme'
  | 'agendada'
  | 'realizada'
  | 'faturamento'

/** Workflow do secretariado (solicitação). Independe da etapa operacional,
 *  mas transições-chave sincronizam as duas (ver cirurgiaController.advanceSolicitacao). */
export type SolicitacaoStatus =
  | 'pendente'
  | 'em_analise'
  | 'aguard_doc'
  | 'autorizada'
  | 'docs_enviados'
  | 'docs_recebidos'
  | 'realizada'
  | 'faturada'
  | 'negada'
  | 'cancelada'

export const SOLICITACAO_STATUS: SolicitacaoStatus[] = [
  'pendente',
  'em_analise',
  'aguard_doc',
  'autorizada',
  'docs_enviados',
  'docs_recebidos',
  'realizada',
  'faturada',
  'negada',
  'cancelada',
]

export type TipoCirurgia = 'eletiva' | 'urgencia'
export type CobrancaStatus = 'pendente' | 'faturada' | 'paga' | 'glosada'

export type EnvioChannel = 'plataforma' | 'email'

export interface ProcedimentoItem {
  nome: string
  particular: boolean
  lateralidade: string
  quantidade: number
}

export interface EquipamentoItem {
  equipamento: string
  observacoes: string
  quantidade: number
}

export interface SangueItem {
  item: string
  quantidade: number
}

export interface CaixaItem {
  caixa: string
  observacoes: string
  quantidade: number
}

export interface ICirurgia {
  id: string
  userId: string
  pacienteId: string
  medicoId: string
  procedimento: string
  hospital: string | null
  dataPrevista: Date | null
  etapa: EtapaCirurgia
  status: 'ativa' | 'concluida' | 'cancelada'
  observacoes: string | null
  /** Workflow do secretariado (telas Solicitações/Realizadas). */
  solicitacao: SolicitacaoStatus
  tipo: TipoCirurgia
  dataRealizacao: Date | null
  cobranca: CobrancaStatus
  /** Nº do aviso/guia/protocolo junto ao convênio. */
  guia: string | null
  /** Validade da autorização (gera alerta de vencimento no hub). */
  validadeAut: Date | null
  /** Canal de envio do pedido: plataforma do convênio ou e-mail. */
  envio: EnvioChannel | null
  /** Destino do repasse do honorário (HOSPITAL, COOPERCOC, PARTICULAR...). */
  repasse: string | null
  /** Motivo de negada/cancelada/desistência. */
  motivo: string | null
  /** Indica se a cirurgia tem OPME (o PDF/material será anexado nos documentos). */
  temOpme: boolean
  /** Campos do formulário de Solicitação de cirurgia (página única). */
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
  alergicoLatex: boolean | null
  necessidadesEspeciais: boolean | null
  procedimentos: ProcedimentoItem[]
  indicacaoClinica: string | null
  equipamentos: EquipamentoItem[]
  sangue: SangueItem[]
  caixas: CaixaItem[]
  rascunho: boolean
  /** Data de envio (entrada da solicitação) e vencimentos em dias úteis. */
  dataEntrada: Date | null
  vencimentoHospital: Date | null
  vencimentoConvenio: Date | null
  /** Flags da solicitação para indicadores da Visão Geral. */
  liminar: boolean
  parcial: boolean
  /** Repasse é dado financeiro: a API só devolve para administradores. */
  createdAt: Date
  updatedAt: Date
}

const tb_cirurgias = mongoose.model<ICirurgia>(
  'tb_cirurgias',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      pacienteId: { type: String, required: true, index: true },
      // Pode ficar vazio (médico opcional no formulário); o escopo do médico usa este campo.
      medicoId: { type: String, default: '', index: true },
      // Rascunhos podem não ter procedimento ainda (string vazia).
      procedimento: { type: String, default: '', trim: true },
      hospital: { type: String, default: null, trim: true },
      dataPrevista: { type: Date, default: null, index: true },
      etapa: {
        type: String,
        enum: ['solicitacao', 'autorizacao', 'opme', 'agendada', 'realizada', 'faturamento'],
        default: 'solicitacao',
        index: true,
      },
      status: { type: String, enum: ['ativa', 'concluida', 'cancelada'], default: 'ativa', index: true },
      observacoes: { type: String, default: null },
      solicitacao: {
        type: String,
        enum: ['pendente', 'em_analise', 'aguard_doc', 'autorizada', 'docs_enviados', 'docs_recebidos', 'realizada', 'faturada', 'negada', 'cancelada'],
        default: 'pendente',
        index: true,
      },
      tipo: { type: String, enum: ['eletiva', 'urgencia'], default: 'eletiva' },
      dataRealizacao: { type: Date, default: null },
      cobranca: {
        type: String,
        enum: ['pendente', 'faturada', 'paga', 'glosada'],
        default: 'pendente',
        index: true,
      },
      guia: { type: String, default: null, trim: true },
      validadeAut: { type: Date, default: null, index: true },
      envio: { type: String, enum: ['plataforma', 'email'], default: null },
      repasse: { type: String, default: null, trim: true },
      motivo: { type: String, default: null, trim: true },
      temOpme: { type: Boolean, default: false },
      horaPrevista: { type: String, default: null, trim: true },
      duracao: { type: String, default: null, trim: true },
      bloco: { type: String, default: null, trim: true },
      tecnica: { type: String, default: null, trim: true },
      regiao: { type: String, default: null, trim: true },
      observacoesMedico: { type: String, default: null },
      regime: { type: String, default: null, trim: true },
      diarias: { type: String, default: null, trim: true },
      procedencia: { type: String, default: null, trim: true },
      codigoAtendimento: { type: String, default: null, trim: true },
      acomodacao: { type: String, default: null, trim: true },
      classificacaoGestacional: { type: String, default: null, trim: true },
      idadeGestacional: { type: String, default: null, trim: true },
      // null = ainda não respondido (obrigatório apenas no envio, não no rascunho).
      alergicoLatex: { type: Boolean, default: null },
      necessidadesEspeciais: { type: Boolean, default: null },
      procedimentos: {
        type: [
          new Schema(
            {
              nome: { type: String, required: true, trim: true },
              particular: { type: Boolean, default: false },
              lateralidade: { type: String, default: null, trim: true },
              quantidade: { type: Number, default: 1, min: 1 },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      indicacaoClinica: { type: String, default: null },
      equipamentos: {
        type: [
          new Schema(
            {
              equipamento: { type: String, default: '', trim: true },
              observacoes: { type: String, default: '', trim: true },
              quantidade: { type: Number, default: 1, min: 1 },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      sangue: {
        type: [
          new Schema(
            {
              item: { type: String, default: '', trim: true },
              quantidade: { type: Number, default: 1, min: 1 },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      caixas: {
        type: [
          new Schema(
            {
              caixa: { type: String, default: '', trim: true },
              observacoes: { type: String, default: '', trim: true },
              quantidade: { type: Number, default: 1, min: 1 },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      rascunho: { type: Boolean, default: false, index: true },
      dataEntrada: { type: Date, default: null, index: true },
      vencimentoHospital: { type: Date, default: null, index: true },
      vencimentoConvenio: { type: Date, default: null, index: true },
      liminar: { type: Boolean, default: false, index: true },
      parcial: { type: Boolean, default: false, index: true },
    },
    { timestamps: true },
  ),
)

tb_cirurgias.schema.index({ userId: 1, etapa: 1 })
tb_cirurgias.schema.index({ userId: 1, dataPrevista: -1 })
tb_cirurgias.schema.index({ userId: 1, solicitacao: 1 })
tb_cirurgias.schema.index({ userId: 1, cobranca: 1 })
tb_cirurgias.schema.index({ userId: 1, medicoId: 1 })

export default tb_cirurgias
