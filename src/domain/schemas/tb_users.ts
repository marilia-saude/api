import { Schema } from 'mongoose'
import mongoose from '../../providers/mongoose.ts'
import { v4 as uuidv4 } from 'uuid'

export type UserStatus = 'active' | 'inactive' | 'blocked'

/** Papel de acesso: admin (tudo), user (operador do secretariado), assistent (operacional restrito), medico (próprios processos). */
export type AccessType = 'user' | 'admin' | 'assistent' | 'medico'

export interface IUser {
  id: string
  name: string
  email: string
  passwordHash: string
  role?: AccessType
  type: AccessType
  status: UserStatus
  /**
   * Tenant do usuário. Null/ausente em administradores (o tenant é o próprio id).
   * Filhos criados por um admin apontam para o id desse admin.
   */
  ownerUserId: string | null
  /** Vínculo 1:1 do usuário do tipo `medico` com o cadastro em tb_medicos. */
  medicoId: string | null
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
  /** Verificação em duas etapas (código por e-mail). Sempre ativa por padrão. */
  twoFactorEnabled: boolean
  twoFactorCodeHash: string | null
  twoFactorExpiresAt: Date | null
  twoFactorAttempts: number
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
      type: { type: String, enum: ['user', 'admin', 'assistent', 'medico'], default: 'user', index: true },
      status: { type: String, enum: ['active', 'inactive', 'blocked'], default: 'inactive', index: true },
      ownerUserId: { type: String, default: null, index: true },
      medicoId: { type: String, default: null, index: true },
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
      twoFactorEnabled: { type: Boolean, default: true },
      twoFactorCodeHash: { type: String, default: null },
      twoFactorExpiresAt: { type: Date, default: null },
      twoFactorAttempts: { type: Number, default: 0 },
    },
    { timestamps: true },
  ),
)

export default tb_users
