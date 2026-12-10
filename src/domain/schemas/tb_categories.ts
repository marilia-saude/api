import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface ICategory {
  id: string
  userId: string
  name: string
  kind: 'income' | 'expense'
  bucket: 'needs' | 'wants' | 'savings'
  color: string
  isDefault: boolean
  createdAt: Date
  updatedAt: Date
}

const tb_categories = mongoose.model<ICategory>(
  'tb_categories',
  new Schema<ICategory>(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      name: { type: String, required: true, trim: true },
      kind: { type: String, enum: ['income', 'expense'], required: true },
      bucket: { type: String, enum: ['needs', 'wants', 'savings'], default: 'needs' },
      color: { type: String, default: '#0e7c66' },
      isDefault: { type: Boolean, default: false },
    },
    { timestamps: true },
  ),
)

export default tb_categories
