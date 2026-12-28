import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IPaciente {
  id: string
  userId: string
  nome: string
  cpf: string | null
  carteirinha: string | null
  dataNascimento: Date | null
  convenio: string | null
  telefone: string | null
  medicoId: string | null
  observacoes: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_pacientes = mongoose.model<IPaciente>(
  'tb_pacientes',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      nome: { type: String, required: true, trim: true, index: true },
      cpf: { type: String, default: null, trim: true },
      carteirinha: { type: String, default: null, trim: true, index: true },
      dataNascimento: { type: Date, default: null },
      convenio: { type: String, default: null, trim: true, index: true },
      telefone: { type: String, default: null },
      medicoId: { type: String, default: null, index: true },
      observacoes: { type: String, default: null },
    },
    { timestamps: true },
  ),
)

tb_pacientes.schema.index({ userId: 1, nome: 1 })

export default tb_pacientes
