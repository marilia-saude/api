import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export type DeviceStatus = 'pending' | 'authorized' | 'revoked'

export interface IDevice {
  id: string
  /** Tenant (dono) — isolamento por escritório. */
  userId: string
  /** Conta do usuário que faz login neste dispositivo. */
  userAccountId: string
  /** Identificador persistente gerado no navegador (localStorage). */
  deviceId: string
  name: string
  userAgent: string | null
  status: DeviceStatus
  lastSeenAt: Date | null
  authorizedAt: Date | null
  authorizedBy: string | null
  revokedAt: Date | null
  revokedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const tb_devices = mongoose.model<IDevice>(
  'tb_devices',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      userId: { type: String, required: true, index: true },
      userAccountId: { type: String, required: true, index: true },
      deviceId: { type: String, required: true, index: true },
      name: { type: String, default: 'Computador', trim: true },
      userAgent: { type: String, default: null },
      status: { type: String, enum: ['pending', 'authorized', 'revoked'], default: 'pending', index: true },
      lastSeenAt: { type: Date, default: null },
      authorizedAt: { type: Date, default: null },
      authorizedBy: { type: String, default: null },
      revokedAt: { type: Date, default: null },
      revokedBy: { type: String, default: null },
    },
    { timestamps: true },
  ),
)

tb_devices.schema.index({ userAccountId: 1, deviceId: 1 }, { unique: true })
tb_devices.schema.index({ userId: 1, userAccountId: 1 })

export default tb_devices
