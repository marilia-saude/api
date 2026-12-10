import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface ITask {
  id: string
  userId: string
  projectId: string
  title: string
  status: 'todo' | 'doing' | 'done'
  position: number
  dueDate: Date | null
  createdAt: Date
  updatedAt: Date
}

const tb_tasks = mongoose.model<ITask>(
  'tb_tasks',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      projectId: { type: String, required: true, index: true },
      title: { type: String, required: true, trim: true },
      status: { type: String, enum: ['todo', 'doing', 'done'], default: 'todo' },
      position: { type: Number, default: 0 },
      dueDate: { type: Date, default: null },
    },
    { timestamps: true },
  ),
)

export default tb_tasks
