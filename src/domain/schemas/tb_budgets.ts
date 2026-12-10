import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IBudget {
  id: string
  userId: string
  categoryId: string
  categoryName: string
  /** "YYYY-MM" para um mês específico; null = teto recorrente em todos os meses. */
  month: string | null
  limitAmount: number
  createdAt: Date
  updatedAt: Date
}

const tb_budgets = mongoose.model<IBudget>(
  'tb_budgets',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      categoryId: { type: String, required: true },
      categoryName: { type: String, required: true },
      month: { type: String, default: null },
      limitAmount: { type: Number, required: true, min: 0.01 },
    },
    { timestamps: true },
  ),
)

tb_budgets.schema.index({ userId: 1, month: 1 })

export default tb_budgets
