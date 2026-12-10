import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IGoal {
  id: string
  userId: string
  title: string
  description: string | null
  targetAmount: number
  savedAmount: number
  deadline: Date | null
  status: 'active' | 'completed' | 'archived'
  createdAt: Date
  updatedAt: Date
}

const tb_goals = mongoose.model<IGoal>(
  'tb_goals',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      title: { type: String, required: true, trim: true },
      description: { type: String, default: null },
      targetAmount: { type: Number, required: true, min: 0.01 },
      savedAmount: { type: Number, default: 0, min: 0 },
      deadline: { type: Date, default: null },
      status: { type: String, enum: ['active', 'completed', 'archived'], default: 'active' },
    },
    { timestamps: true },
  ),
)

export default tb_goals
