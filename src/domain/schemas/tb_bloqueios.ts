import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

/**
 * Bloqueios de agenda — períodos/turnos em que um médico não opera.
 * Cada bloqueio é vinculado a um médico (medicoId). Registros antigos sem
 * medicoId são tratados como bloqueio geral (todos os médicos).
 */
export type TurnoBloqueio = 'manha' | 'tarde' | 'dia'

export interface IBloqueio {
  id: string
  userId: string
  medicoId: string | null
  /** Data inicial do bloqueio (mantido também por compatibilidade). */
  data: Date
  dataInicio: Date
  dataFim: Date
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
      medicoId: { type: String, default: null, index: true },
      data: { type: Date, required: true, index: true },
      dataInicio: { type: Date, default: null, index: true },
      dataFim: { type: Date, default: null, index: true },
      turno: { type: String, enum: ['manha', 'tarde', 'dia'], default: 'dia' },
      motivo: { type: String, default: null, trim: true },
    },
    { timestamps: true },
  ),
)

tb_bloqueios.schema.index({ userId: 1, data: 1 })
tb_bloqueios.schema.index({ userId: 1, medicoId: 1, dataInicio: 1, dataFim: 1 })

export default tb_bloqueios
