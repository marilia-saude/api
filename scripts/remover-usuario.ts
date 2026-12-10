import { connectDB, mongoose } from '../src/providers/mongoose.ts'
import tb_users from '../src/domain/schemas/tb_users.ts'
const email = String(process.argv[2] ?? '').trim().toLowerCase()
await connectDB()
const removed = await tb_users.findOneAndDelete({ email }).lean()
console.log(removed ? `OK removido: ${removed.email}` : 'Não encontrado.')
await mongoose.disconnect()
process.exit(0)
