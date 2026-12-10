import { connectDB } from '../src/providers/mongoose.ts'
import tb_users from '../src/domain/schemas/tb_users.ts'
const email = process.argv[2] ?? ''
await connectDB()
const updated = await tb_users.findOneAndUpdate(
  { email: email.toLowerCase() },
  { $set: { emailVerified: true, status: 'active' } },
  { new: true },
).lean()
console.log(updated ? `OK ativado: ${updated.email} (${updated.status})` : 'Usuário não encontrado')
process.exit(0)
