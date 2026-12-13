import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

/**
 * Evolução do caso — log textual acumulativo (coluna EVOLUÇÃO da planilha:
 * "DD/MM - texto (INICIAIS)"). Entradas manuais do secretariado + registros
 * automáticos de transição (solicitação, cobrança, etapa).
 */
export interface IEvolucao {
  id: string
  userId: string
  cirurgiaId: string
  texto: string
  autor: string
  automatica: boolean
  createdAt: Date
  updatedAt: Date
}

const tb_evolucoes = mongoose.model<IEvolucao>(
  'tb_evolucoes',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      cirurgiaId: { type: String, required: true, index: true },
      texto: { type: String, required: true, trim: true, maxlength: 2000 },
      autor: { type: String, required: true, trim: true },
      automatica: { type: Boolean, default: false, index: true },
    },
    { timestamps: true },
  ),
)

tb_evolucoes.schema.index({ userId: 1, cirurgiaId: 1, createdAt: -1 })

export default tb_evolucoes
