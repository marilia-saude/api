import bcrypt from 'bcrypt'
import { connectDB, mongoose } from '../src/providers/mongoose.ts'
import tb_users from '../src/domain/schemas/tb_users.ts'
import { normalizeAccessType, type AccessType } from '../src/constants/access.ts'
import { env } from '../src/config/env.ts'
import { adminEmailList } from '../src/modules/users/adminEmails.ts'

// Uso: npx tsx scripts/criar-usuario.ts <email> <senha> [type] [status] [nome]
// Idempotente: se o e-mail já existir, atualiza a conta (senha, papel, status).
const [, , emailArg, passwordArg, typeArg, statusArg, nameArg] = process.argv

const email = String(emailArg ?? '').trim().toLowerCase()
const password = String(passwordArg ?? '')
const type: AccessType = normalizeAccessType(typeArg ?? 'user')
const status = statusArg === 'inactive' || statusArg === 'blocked' ? statusArg : 'active'

if (!email || !password) {
  console.error('Uso: npx tsx scripts/criar-usuario.ts <email> <senha> [admin|user|assistent] [active|inactive|blocked] [nome]')
  process.exit(1)
}

await connectDB()

const passwordHash = await bcrypt.hash(password, 10)
const adminPatch =
  type === 'admin'
    ? {
        plan: 'pro',
        manualAccess: true,
        planSource: 'admin',
        planUpdatedAt: new Date(),
      }
    : {}

const existing = await tb_users.findOne({ email }).lean()

if (existing) {
  await tb_users.updateOne(
    { id: existing.id },
    {
      $set: {
        ...(nameArg ? { name: String(nameArg).trim() } : {}),
        passwordHash,
        type,
        status,
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationExpires: null,
        resetTokenHash: null,
        resetTokenExpires: null,
        ...adminPatch,
      },
    },
  )
  console.log(`OK atualizado: ${email} (type=${type}, status=${status})`)
} else {
  const created = await tb_users.create({
    name: nameArg ? String(nameArg).trim() : (email.split('@')[0] ?? 'Usuário'),
    email,
    passwordHash,
    type,
    status,
    emailVerified: true,
    plan: type === 'admin' ? 'pro' : 'free',
    manualAccess: type === 'admin',
    planSource: type === 'admin' ? 'admin' : 'default',
    planUpdatedAt: type === 'admin' ? new Date() : null,
    emailVerificationTokenHash: null,
    emailVerificationExpires: null,
    resetTokenHash: null,
    resetTokenExpires: null,
  })
  console.log(`OK criado: ${created.email} (type=${created.type}, status=${created.status})`)
}

if (type === 'admin' && env.ADMIN_STRICT && !adminEmailList().includes(email)) {
  console.warn(
    `AVISO: ADMIN_STRICT=true e ${email} não está em ADMIN_EMAILS. ` +
      'Adicione o e-mail em ADMIN_EMAILS no .env para o admin não ser rebaixado ao reiniciar.',
  )
}

await mongoose.disconnect()
process.exit(0)
