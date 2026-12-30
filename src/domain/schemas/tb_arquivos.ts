import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'

/**
 * Controle dos arquivos hospedados na Bunny Storage.
 *
 * O objeto é salvo em:
 *   <ENVIRONMENT>/<medicoId>/<pacienteId>/<id>.<extensao>
 * onde <id> é um identificador alfanumérico aleatório de 16 caracteres.
 * O nome original fica só no banco (nomeOriginal) para exibição/download.
 */
export interface IArquivo {
  id: string
  userId: string
  ambiente: string
  medicoId: string
  pacienteId: string
  prontuarioId: string | null
  cirurgiaId: string | null
  tipo: string
  nomeOriginal: string
  extensao: string
  contentType: string
  tamanho: number
  hospital: string | null
  data: Date
  observacoes: string | null
  /** Caminho relativo dentro da Storage Zone (sem a zona). */
  path: string
  /** URL pública via CDN/Pull Zone. */
  cdnUrl: string
  /** URL direta da Storage API (exige AccessKey da Storage Zone). */
  directUrl: string
  createdAt: Date
  updatedAt: Date
}

const tb_arquivos = mongoose.model<IArquivo>(
  'tb_arquivos',
  new Schema(
    {
      id: { type: String, required: true, unique: true, length: 16 },
      userId: { type: String, required: true, index: true },
      ambiente: { type: String, required: true, uppercase: true, trim: true, index: true },
      medicoId: { type: String, required: true, index: true },
      pacienteId: { type: String, required: true, index: true },
      prontuarioId: { type: String, default: null, trim: true, index: true },
      cirurgiaId: { type: String, default: null, trim: true, index: true },
      tipo: { type: String, required: true, trim: true, index: true },
      nomeOriginal: { type: String, required: true, trim: true },
      extensao: { type: String, required: true, lowercase: true, trim: true },
      contentType: { type: String, required: true, trim: true },
      tamanho: { type: Number, required: true, min: 1 },
      hospital: { type: String, default: null, trim: true, index: true },
      data: { type: Date, required: true, index: true },
      observacoes: { type: String, default: null },
      path: { type: String, required: true, unique: true },
      cdnUrl: { type: String, required: true },
      directUrl: { type: String, required: true },
    },
    { timestamps: true },
  ),
)

tb_arquivos.schema.index({ userId: 1, ambiente: 1, data: -1 })
tb_arquivos.schema.index({ userId: 1, medicoId: 1, data: -1 })
tb_arquivos.schema.index({ userId: 1, pacienteId: 1, data: -1 })
tb_arquivos.schema.index({ userId: 1, hospital: 1, data: -1 })
tb_arquivos.schema.index({ userId: 1, prontuarioId: 1 })
tb_arquivos.schema.index({ userId: 1, ambiente: 1, tipo: 1 })

export default tb_arquivos
