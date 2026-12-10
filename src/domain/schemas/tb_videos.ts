import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export interface IVideo {
  id: string
  title: string
  channel: string
  youtubeId: string
  track: 'financas' | 'saude' | 'estilo'
  description: string | null
  position: number
  createdAt: Date
  updatedAt: Date
}

const tb_videos = mongoose.model<IVideo>(
  'tb_videos',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      title: { type: String, required: true, trim: true },
      channel: { type: String, required: true, trim: true },
      youtubeId: { type: String, required: true, trim: true },
      track: { type: String, enum: ['financas', 'saude', 'estilo'], default: 'financas' },
      description: { type: String, default: null },
      position: { type: Number, default: 0 },
    },
    { timestamps: true },
  ),
)

export default tb_videos
