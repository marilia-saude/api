import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export type RelatorioTipo = 'cirurgias' | 'financeiro' | 'autorizacoes' | 'geral'

export interface IRelatorio {
  id: string
  userId: string
  nome: string
  descricao: string | null
  tipo: RelatorioTipo
  /** Filtros usados na geração (tipo, período, médico, paciente). */
  filtros: Record<string, unknown>
  /** Snapshot completo do relatório gerado (para visualização fiel). */
  dados: Record<string, unknown>
  medicoId: string | null
  medicoNome: string | null
  pacienteId: string | null
  pacienteNome: string | null
  periodoInicio: Date | null
  periodoFim: Date | null
  createdAt: Date
  updatedAt: Date
}

const tb_relatorios = mongoose.model<IRelatorio>(
  'tb_relatorios',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      nome: { type: String, required: true, trim: true },
      descricao: { type: String, default: null, trim: true },
      tipo: {
        type: String,
        enum: ['cirurgias', 'financeiro', 'autorizacoes', 'geral'],
        required: true,
        index: true,
      },
      filtros: { type: Schema.Types.Mixed, default: {} },
      dados: { type: Schema.Types.Mixed, default: {} },
      medicoId: { type: String, default: null, index: true },
      medicoNome: { type: String, default: null, trim: true },
      pacienteId: { type: String, default: null, index: true },
      pacienteNome: { type: String, default: null, trim: true },
      periodoInicio: { type: Date, default: null },
      periodoFim: { type: Date, default: null },
    },
    { timestamps: true },
  ),
)

tb_relatorios.schema.index({ userId: 1, createdAt: -1 })

export default tb_relatorios
