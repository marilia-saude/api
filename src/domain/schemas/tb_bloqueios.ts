import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

/**
 * Bloqueios de agenda — dias/turnos em que o médico não opera
 * (regras do cabeçalho da agenda + linhas "NÃO AGENDAR" da planilha).
 */
export type TurnoBloqueio = 'manha' | 'tarde' | 'dia'

export interface IBloqueio {
  id: string
  userId: string
  /** Dia bloqueado (comparação por dia, ignore o horário). */
  data: Date
  turno: TurnoBloqueio
  motivo: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_bloqueios = mongoose.model<IBloqueio>(
  'tb_bloqueios',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      data: { type: Date, required: true, index: true },
      turno: { type: String, enum: ['manha', 'tarde', 'dia'], default: 'dia' },
      motivo: { type: String, default: null, trim: true },
    },
    { timestamps: true },
  ),
)

tb_bloqueios.schema.index({ userId: 1, data: 1 })

export default tb_bloqueios
