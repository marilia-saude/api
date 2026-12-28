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
      medicoId: { type: String, required: true, index: true },
      procedimento: { type: String, required: true, trim: true },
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
    },
    { timestamps: true },
  ),
)

tb_cirurgias.schema.index({ userId: 1, etapa: 1 })
tb_cirurgias.schema.index({ userId: 1, dataPrevista: -1 })
tb_cirurgias.schema.index({ userId: 1, solicitacao: 1 })
tb_cirurgias.schema.index({ userId: 1, cobranca: 1 })

export default tb_cirurgias
