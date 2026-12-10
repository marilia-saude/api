import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export type UserStatus = 'active' | 'inactive' | 'blocked'

/** Papel de acesso: admin (tudo), user (operador do secretariado), assistent (operacional restrito). */
export type AccessType = 'user' | 'admin' | 'assistent'

export interface IUser {
  id: string
  name: string
  email: string
  passwordHash: string
  role?: AccessType
  type: AccessType
  status: UserStatus
  /** false até o usuário clicar no link de confirmação enviado por e-mail. */
  emailVerified: boolean
  emailVerificationTokenHash: string | null
  emailVerificationExpires: Date | null
  plan: string
  /** true quando o plano foi concedido à mão pelo admin (não expira por assinatura). */
  manualAccess: boolean
  planSource: 'default' | 'admin' | 'webhook'
  planUpdatedAt: Date | null
  resetTokenHash: string | null
  resetTokenExpires: Date | null
  createdAt: Date
  updatedAt: Date
}

const tb_users = mongoose.model<IUser>(
  'tb_users',
  new Schema(
    {
      id: { type: String, required: true, unique: true, default: () => uuidv4() as string },
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      passwordHash: { type: String, required: true },
      type: { type: String, enum: ['user', 'admin', 'assistent'], default: 'user', index: true },
      status: { type: String, enum: ['active', 'inactive', 'blocked'], default: 'inactive', index: true },
      emailVerified: { type: Boolean, default: false, index: true },
      emailVerificationTokenHash: { type: String, default: null },
      emailVerificationExpires: { type: Date, default: null },
      plan: { type: String, default: 'free', lowercase: true, trim: true, index: true },
      manualAccess: { type: Boolean, default: false },
      planSource: {
        type: String,
        enum: ['default', 'admin', 'webhook'],
        default: 'default',
      },
      planUpdatedAt: { type: Date, default: null },
      resetTokenHash: { type: String, default: null },
      resetTokenExpires: { type: Date, default: null },
    },
    { timestamps: true },
  ),
)

export default tb_users
