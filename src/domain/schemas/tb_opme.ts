import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IOpme {
  id: string
  userId: string
  cirurgiaId: string
  item: string
  descricao: string | null
  fornecedor: string | null
  quantidade: number
  status: 'solicitado' | 'aprovado' | 'entregue'
  createdAt: Date
  updatedAt: Date
}

const tb_opme = mongoose.model<IOpme>(
  'tb_opme',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      cirurgiaId: { type: String, required: true, index: true },
      item: { type: String, required: true, trim: true },
      descricao: { type: String, default: null, trim: true },
      fornecedor: { type: String, default: null, trim: true },
      quantidade: { type: Number, required: true, min: 1, default: 1 },
      status: { type: String, enum: ['solicitado', 'aprovado', 'entregue'], default: 'solicitado', index: true },
    },
    { timestamps: true },
  ),
)

export default tb_opme
