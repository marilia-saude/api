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
    },
    { timestamps: true },
  ),
)

tb_cirurgias.schema.index({ userId: 1, etapa: 1 })
tb_cirurgias.schema.index({ userId: 1, dataPrevista: -1 })

export default tb_cirurgias
