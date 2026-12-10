import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IAutorizacao {
  id: string
  userId: string
  cirurgiaId: string
  guia: string | null
  convenio: string
  status: 'pendente' | 'aprovada' | 'negada'
  validade: Date | null
  observacoes: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_autorizacoes = mongoose.model<IAutorizacao>(
  'tb_autorizacoes',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      cirurgiaId: { type: String, required: true, index: true },
      guia: { type: String, default: null, trim: true },
      convenio: { type: String, required: true, trim: true },
      status: { type: String, enum: ['pendente', 'aprovada', 'negada'], default: 'pendente', index: true },
      validade: { type: Date, default: null },
      observacoes: { type: String, default: null },
    },
    { timestamps: true },
  ),
)

export default tb_autorizacoes
