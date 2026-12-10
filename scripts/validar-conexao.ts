import { connectDB, mongoose } from '../src/providers/mongoose.ts'
import { env } from '../src/config/env.ts'

console.log('ENV:', {
  port: env.PORT,
  mongoUri: env.MONGO_URI ? '(MONGO_URI definida)' : '(montada via USER/URL/ENV)',
  mongoEnv: env.MONGO_ENVIRONMENT,
  mongoUser: env.MONGO_USER || '(vazio)',
  emailProvider: env.EMAIL_PROVIDER || '(nenhum)',
  resendKey: env.RESEND_API_KEY ? `${env.RESEND_API_KEY.slice(0, 5)}...(${env.RESEND_API_KEY.length} chars)` : '(vazia)',
  emailFrom: env.EMAIL_FROM,
})

await connectDB()
const admin = mongoose.connection.db?.admin()
if (admin) {
  const ping = await admin.ping()
  console.log('PING MongoDB:', ping)
}
const collections = await mongoose.connection.db?.listCollections().toArray()
console.log('Collections:', (collections ?? []).map((c) => c.name))
await mongoose.disconnect()
console.log('OK - validação de conexão concluída')
