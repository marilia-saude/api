import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'

/**
 * Conteúdo de arquivos guardados no banco (fallback quando a Bunny Storage
 * não está configurada ou recusa a credencial). Mantido em coleção separada
 * para não pesar nas listagens de tb_arquivos.
 */
export interface IArquivoConteudo {
  arquivoId: string
  userId: string
  data: Buffer
  contentType: string
  createdAt: Date
  updatedAt: Date
}

const tb_arquivos_conteudo = mongoose.model<IArquivoConteudo>(
  'tb_arquivos_conteudo',
  new Schema(
    {
      arquivoId: { type: String, required: true, unique: true, index: true },
      userId: { type: String, required: true, index: true },
      data: { type: Buffer, required: true },
      contentType: { type: String, required: true },
    },
    { timestamps: true },
  ),
)

export default tb_arquivos_conteudo
