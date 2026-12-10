import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IAgendamento {
  id: string
  userId: string
  cirurgiaId: string
  data: Date
  sala: string | null
  status: 'agendado' | 'realizado' | 'cancelado'
  observacoes: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_agendamentos = mongoose.model<IAgendamento>(
  'tb_agendamentos',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      cirurgiaId: { type: String, required: true, index: true },
      data: { type: Date, required: true, index: true },
      sala: { type: String, default: null, trim: true },
      status: { type: String, enum: ['agendado', 'realizado', 'cancelado'], default: 'agendado', index: true },
      observacoes: { type: String, default: null },
    },
    { timestamps: true },
  ),
)

tb_agendamentos.schema.index({ userId: 1, data: 1 })

export default tb_agendamentos
