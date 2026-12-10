import bcrypt from 'bcrypt'
import { connectDB, mongoose } from '../src/providers/mongoose.ts'
import tb_users from '../src/domain/schemas/tb_users.ts'
import { normalizeAccessType, type AccessType } from '../src/constants/access.ts'

// Uso: npx tsx scripts/criar-usuario.ts <email> <senha> [type] [status]
const [, , emailArg, passwordArg, typeArg, statusArg] = process.argv

const email = String(emailArg ?? '').trim().toLowerCase()
const password = String(passwordArg ?? '')
const type: AccessType = normalizeAccessType(typeArg ?? 'user')
const status = statusArg === 'inactive' || statusArg === 'blocked' ? statusArg : 'active'

if (!email || !password) {
  console.error('Uso: npx tsx scripts/criar-usuario.ts <email> <senha> [admin|user|assistent] [active|inactive|blocked]')
  process.exit(1)
}

await connectDB()

const existing = await tb_users.findOne({ email }).lean()
if (existing) {
  console.error(`Já existe conta com este e-mail (type=${existing.type}, status=${existing.status}).`)
  await mongoose.disconnect()
  process.exit(1)
}

const passwordHash = await bcrypt.hash(password, 10)
const created = await tb_users.create({
  name: email.split('@')[0] ?? 'Usuário',
  email,
  passwordHash,
  type,
  status,
  emailVerified: true,
  plan: 'free',
  manualAccess: false,
  planSource: 'default',
  planUpdatedAt: null,
  resetTokenHash: null,
  resetTokenExpires: null,
})

console.log(`OK criado: ${created.email} (type=${created.type}, status=${created.status})`)
await mongoose.disconnect()
process.exit(0)
