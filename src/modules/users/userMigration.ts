import { env } from '../../config/env.ts'
import { adminEmailList } from './adminEmails.ts'
import { normalizePlanCode } from '../../constants/planAccess.ts'
import tb_users from '../../domain/schemas/tb_users.ts'

let migrationDone = false

/**
 * Migração idempotente do antigo `role` para o campo `type` (admin|user|assistent).
 * - O `type` passa a ser a fonte de verdade.
 * - O campo legado `role` é removido do documento.
 * - E-mails de ADMIN_EMAILS sempre viram admin (e o dono ganha Pro).
 * - Contas que viraram admin pelo antigo "primeiro usuário vira admin" são
 *   rebaixadas, garantindo que cadastro público nunca dê acesso à gestão.
 */
export async function migrateUserTypes(): Promise<void> {
  if (migrationDone) return
  migrationDone = true

  const users = await tb_users.collection.find({}).toArray()
  for (const user of users) {
    const legacy = String(user['role'] ?? '').toLowerCase()
    const rawType = String(user['type'] ?? '').toLowerCase()
    const type =
      rawType === 'admin' || rawType === 'assistent' || rawType === 'medico'
        ? rawType
        : rawType === 'user'
          ? 'user'
          : legacy === 'admin' || legacy === 'assistent' || legacy === 'medico'
            ? legacy
            : 'user'

    const patch: Record<string, unknown> = {}
    if (user['type'] !== type) patch['type'] = type
    if ('role' in user) patch['role'] = ''
    if (Object.keys(patch).length === 0) continue

    const update: Record<string, unknown> = {}
    if (patch['type']) update['$set'] = { type: patch['type'] }
    if (patch['role'] === '') update['$unset'] = { role: '' }

    await tb_users.collection.updateOne({ id: user['id'] }, update)
  }

  await syncAdminEmails()

  // Status antigo `disabled` passa a se chamar `blocked`.
  const blocked = await tb_users.collection.updateMany({ status: 'disabled' }, { $set: { status: 'blocked' } })
  if (blocked.modifiedCount > 0) {
    console.log(`[usuarios] ${blocked.modifiedCount} conta(s) migrada(s) de disabled para blocked.`)
  }

  // Contas criadas antes da confirmação de e-mail já usavam o sistema:
  // marcamos como verificadas apenas quem ainda não tem o campo (nunca os
  // novos cadastros, que nascem com `emailVerified: false`).
  const legacy = await tb_users.collection.updateMany(
    { emailVerified: { $exists: false } },
    { $set: { emailVerified: true } },
  )
  if (legacy.modifiedCount > 0) {
    console.log(`[usuarios] ${legacy.modifiedCount} conta(s) antiga(s) marcada(s) como e-mail confirmado.`)
  }

  // Verificação em duas etapas passa a valer para todas as contas existentes.
  const twoFactor = await tb_users.collection.updateMany(
    { twoFactorEnabled: { $exists: false } },
    { $set: { twoFactorEnabled: true } },
  )
  if (twoFactor.modifiedCount > 0) {
    console.log(`[usuarios] ${twoFactor.modifiedCount} conta(s) migrada(s) com verificação em duas etapas ativa.`)
  }

  // Contas de funcionários criadas antes do isolamento por tenant passam a
  // pertencer ao único administrador da base (escritório com um só admin).
  const admins = await tb_users.collection
    .find({ type: 'admin', $or: [{ ownerUserId: null }, { ownerUserId: { $exists: false } }] })
    .project({ id: 1 })
    .toArray()
  if (admins.length === 1) {
    const adminId = String(admins[0]?.['id'] ?? '')
    if (adminId) {
      const children = await tb_users.collection.updateMany(
        {
          id: { $ne: adminId },
          type: { $ne: 'admin' },
          $or: [{ ownerUserId: null }, { ownerUserId: { $exists: false } }],
        },
        { $set: { ownerUserId: adminId } },
      )
      if (children.modifiedCount > 0) {
        console.log(`[usuarios] ${children.modifiedCount} conta(s) vinculada(s) ao administrador da base.`)
      }
    }
  }
}

async function syncAdminEmails(): Promise<void> {
  const emails = adminEmailList()
  if (emails.length === 0) return

  for (const email of emails) {
    const user = await tb_users.findOne({ email }).lean()
    if (!user) continue

    const patch: Record<string, unknown> = {}
    if (user.type !== 'admin') patch['type'] = 'admin'
    if (user.status !== 'active') patch['status'] = 'active'
    if (user.emailVerified !== true) patch['emailVerified'] = true
    if (normalizePlanCode(user.plan) === 'free') {
      patch['plan'] = 'pro'
      patch['manualAccess'] = true
      patch['planSource'] = 'admin'
      patch['planUpdatedAt'] = new Date()
    }

    if (Object.keys(patch).length > 0) {
      await tb_users.collection.updateOne({ id: user['id'] }, { $set: patch })
    }
  }

  await demoteUnauthorizedAdmins(emails)
}

async function demoteUnauthorizedAdmins(emails: string[]): Promise<void> {
  const filter: Record<string, unknown> = {
    type: 'admin',
    email: { $nin: emails },
  }

  // Sem ADMIN_STRICT, remove apenas os admins criados pelo antigo cadastro
  // "primeiro usuário vira admin" (plano free, sem concessão manual do painel).
  if (!env.ADMIN_STRICT) {
    filter['plan'] = 'free'
    filter['planSource'] = { $ne: 'admin' }
    filter['manualAccess'] = { $ne: true }
  }

  const result = await tb_users.collection.updateMany(filter, { $set: { type: 'user' } })
  if (result.modifiedCount > 0) {
    console.warn(`[usuarios] ${result.modifiedCount} admin(s) fora de ADMIN_EMAILS rebaixado(s) para usuário.`)
  }
}
