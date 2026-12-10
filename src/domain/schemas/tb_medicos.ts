import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IMedico {
  id: string
  userId: string
  nome: string
  crm: string
  uf: string
  especialidade: string
  telefone: string | null
  email: string | null
  ativo: boolean
  createdAt: Date
  updatedAt: Date
}

const tb_medicos = mongoose.model<IMedico>(
  'tb_medicos',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      nome: { type: String, required: true, trim: true },
      crm: { type: String, required: true, trim: true },
      uf: { type: String, required: true, trim: true, maxlength: 2 },
      especialidade: { type: String, required: true, trim: true, index: true },
      telefone: { type: String, default: null },
      email: { type: String, default: null, lowercase: true, trim: true },
      ativo: { type: Boolean, default: true, index: true },
    },
    { timestamps: true },
  ),
)

tb_medicos.schema.index({ userId: 1, nome: 1 })
tb_medicos.schema.index({ userId: 1, crm: 1, uf: 1 }, { unique: true })

export default tb_medicos
