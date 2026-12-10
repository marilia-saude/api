import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IProject {
  id: string
  userId: string
  title: string
  description: string | null
  goalId: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_projects = mongoose.model<IProject>(
  'tb_projects',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      title: { type: String, required: true, trim: true },
      description: { type: String, default: null },
      goalId: { type: String, default: null },
    },
    { timestamps: true },
  ),
)

export default tb_projects
