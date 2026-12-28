import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface ILancamento {
  id: string
  userId: string
  tipo: 'receita' | 'despesa'
  valor: number
  descricao: string
  categoria: string | null
  data: Date
  status: 'pago' | 'pendente'
  cirurgiaId: string | null
  pacienteId: string | null
  medicoId: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_lancamentos = mongoose.model<ILancamento>(
  'tb_lancamentos',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      tipo: { type: String, enum: ['receita', 'despesa'], required: true },
      valor: { type: Number, required: true, min: 0.01 },
      descricao: { type: String, required: true, trim: true },
      categoria: { type: String, default: null, trim: true },
      data: { type: Date, required: true, index: true },
      status: { type: String, enum: ['pago', 'pendente'], default: 'pendente', index: true },
      cirurgiaId: { type: String, default: null, index: true },
      pacienteId: { type: String, default: null, index: true },
      medicoId: { type: String, default: null, index: true },
    },
    { timestamps: true },
  ),
)

tb_lancamentos.schema.index({ userId: 1, data: -1 })

export default tb_lancamentos
