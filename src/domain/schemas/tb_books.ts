import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IBook {
  id: string
  title: string
  author: string
  description: string | null
  category: string
  coverUrl: string | null
  pdfUrl: string
  source: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_books = mongoose.model<IBook>(
  'tb_books',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      title: { type: String, required: true, trim: true },
      author: { type: String, required: true, trim: true },
      description: { type: String, default: null },
      category: { type: String, default: 'Desenvolvimento pessoal' },
      coverUrl: { type: String, default: null },
      pdfUrl: { type: String, required: true },
      source: { type: String, default: null },
    },
    { timestamps: true },
  ),
)

export default tb_books
