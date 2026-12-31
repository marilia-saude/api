import './config/env.ts'
import express from 'express'
import type { ErrorRequestHandler, Request, Response } from 'express'
import cors from 'cors'
import { corsOriginCallback } from './config/cors.ts'
import { env, isProduction } from './config/env.ts'
import { connectDB } from './providers/mongoose.ts'
import router from './router.ts'
import { migratePlanCatalog } from './modules/catalog/catalogSeed.ts'
import { migrateUserTypes } from './modules/users/userMigration.ts'
import { expireOverdueSubscriptions } from './modules/plans/subscriptionExpirationService.ts'
import { clearExpiredEmailVerificationTokens } from './modules/auth/authService.ts'

const app = express()

// Um FRONT_URL trocado em produção manda os links de e-mail para localhost,
// quebrando confirmação de conta e redefinição de senha sem erro visível.
if (isProduction && /(^|:\/\/)(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.APP_URL)) {
  console.warn(
    '[config] FRONT_URL/APP_URL aponta para localhost em produção: os links de e-mail vão para o endereço errado.',
  )
}

app.disable('x-powered-by')
app.use(cors({ origin: corsOriginCallback }))
app.use(express.json({ limit: '12mb' }))

// Garante a conexão (inclusive em ambiente serverless, onde cada invocação é nova).
app.use(async (_req, _res, next) => {
  try {
    await connectDB()
    await migratePlanCatalog()
    await migrateUserTypes()
    next()
  } catch (error) {
    next(error)
  }
})

app.use('/api/v1', router)

app.get('/health', (_req: Request, res: Response) => {
  res.json({ success: true, data: { status: 'ok' } })
})

app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Rota não encontrada.' })
})

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof SyntaxError) {
    res.status(400).json({ success: false, message: 'JSON inválido.' })
    return
  }

  if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
    const err = error as { code?: number; keyPattern?: Record<string, unknown>; message?: string }
    const duplicatedKeys = Object.keys(err.keyPattern ?? {})
    const collection = String(err.message ?? '').match(/collection:\s*(\S+)/)?.[1] ?? ''
    if (
      collection.includes('tb_medicos') ||
      (duplicatedKeys.includes('crm') && duplicatedKeys.includes('uf'))
    ) {
      res.status(409).json({
        success: false,
        code: 'CRM_DUPLICADO',
        message:
          'Já existe um médico cadastrado com este CRM/UF. Confira e corrija o CRM do médico existente antes de cadastrar outro.',
      })
      return
    }
    if (collection.includes('tb_devices')) {
      res.status(409).json({
        success: false,
        message: 'Este dispositivo já está registrado. Tente entrar novamente.',
      })
      return
    }
    res.status(409).json({ success: false, message: 'Já existe um registro com estes dados.' })
    return
  }

  console.error(error)
  res.status(500).json({ success: false, message: 'Tivemos um problema momentâneo. Tente novamente em instantes.' })
}

app.use(errorHandler)

const isServerless = Boolean(process.env['VERCEL'])

if (!isServerless) {
  connectDB()
    .then(async () => {
      await migratePlanCatalog()
      await migrateUserTypes()
      // Verificação de validade no boot + uma vez por dia (dev/servidor fixo).
      void expireOverdueSubscriptions().catch((error) => {
        console.error('[assinaturas] falha na verificação inicial:', error)
      })
      void clearExpiredEmailVerificationTokens().catch((error) => {
        console.error('[confirmação] falha na limpeza inicial:', error)
      })
      const day = 24 * 60 * 60 * 1000
      setInterval(() => {
        void expireOverdueSubscriptions().catch((error) => {
          console.error('[assinaturas] falha na verificação diária:', error)
        })
        void clearExpiredEmailVerificationTokens().catch((error) => {
          console.error('[confirmação] falha na limpeza diária:', error)
        })
      }, day)

      app.listen(env.PORT, () => {
        console.log(`🚀 MM Gestão Médica API em http://localhost:${env.PORT}/api/v1`)
      })
    })
    .catch(() => {
      process.exit(1)
    })
}

export default app
