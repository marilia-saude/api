import nodemailer from 'nodemailer'
import { env, isProduction } from '../config/env.ts'

function hasResend(): boolean {
  return env.EMAIL_PROVIDER === 'resend' && Boolean(env.RESEND_API_KEY)
}

function hasSmtp(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USERNAME && env.SMTP_PASSWORD)
}

export function isEmailConfigured(): boolean {
  return hasResend() || hasSmtp()
}

function getTransport() {
  if (!hasSmtp()) return null

  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: { user: env.SMTP_USERNAME, pass: env.SMTP_PASSWORD },
  })
}

function resetPasswordHtml(name: string, url: string): string {
  return `
  <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;color:#0f172a">
    <div style="font-size:20px;font-weight:700;color:#17254a;margin-bottom:24px">MM Gestão Médica</div>
    <h1 style="font-size:22px;margin:0 0 12px">Redefinir sua senha</h1>
    <p style="font-size:14px;line-height:1.6;color:#475569">
      Olá, ${name}. Recebemos um pedido para redefinir a senha da sua conta.
      O link abaixo vale por 1 hora e só pode ser usado uma vez.
    </p>
    <p style="margin:28px 0">
      <a href="${url}" style="background:#17254a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-size:14px;font-weight:600">
        Redefinir senha
      </a>
    </p>
    <p style="font-size:12px;color:#94a3b8">
      Se você não fez esse pedido, ignore este e-mail — sua senha continua a mesma.
    </p>
  </div>`
}

function emailVerificationHtml(name: string, url: string): string {
  return `
  <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;color:#0f172a">
    <div style="font-size:20px;font-weight:700;color:#17254a;margin-bottom:24px">MM Gestão Médica</div>
    <h1 style="font-size:22px;margin:0 0 12px">Confirme seu e-mail</h1>
    <p style="font-size:14px;line-height:1.6;color:#475569">
      Olá, ${name}. Falta pouco para ativar sua conta no MM Gestão Médica.
      Clique no botão abaixo para confirmar seu e-mail. O link vale por 30 minutos e só pode ser usado uma vez.
    </p>
    <p style="margin:28px 0">
      <a href="${url}" style="background:#17254a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-size:14px;font-weight:600">
        Confirmar e-mail
      </a>
    </p>
    <p style="font-size:12px;color:#94a3b8">
      Se você não criou essa conta, ignore este e-mail — nada será ativado.
    </p>
  </div>`
}

async function sendWithResend(to: string, subject: string, html: string): Promise<void> {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html }),
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Resend respondeu ${response.status}: ${detail.slice(0, 200)}`)
  }
}

export async function sendPasswordResetEmail(
  to: string,
  name: string,
  resetUrl: string,
): Promise<{ delivered: boolean }> {
  const subject = 'Redefinição de senha — MM Gestão Médica'
  const html = resetPasswordHtml(name, resetUrl)

  if (hasResend()) {
    await sendWithResend(to, subject, html)
    return { delivered: true }
  }

  const transport = getTransport()

  if (!transport) {
    // Sem provedor configurado: em desenvolvimento exibimos o link no log para permitir o teste do fluxo.
    if (!isProduction) {
      console.log(`[recuperação de senha] ${to} -> ${resetUrl}`)
    }
    return { delivered: false }
  }

  await transport.sendMail({ from: env.SMTP_FROM, to, subject, html })
  return { delivered: true }
}

export async function sendEmailVerificationEmail(
  to: string,
  name: string,
  verificationUrl: string,
): Promise<{ delivered: boolean }> {
  const subject = 'Confirme seu e-mail — MM Gestão Médica'
  const html = emailVerificationHtml(name, verificationUrl)

  if (hasResend()) {
    await sendWithResend(to, subject, html)
    return { delivered: true }
  }

  const transport = getTransport()

  if (!transport) {
    // Sem provedor configurado: em desenvolvimento exibimos o link no log para permitir o teste do fluxo.
    if (!isProduction) {
      console.log(`[confirmação de e-mail] ${to} -> ${verificationUrl}`)
    }
    return { delivered: false }
  }

  await transport.sendMail({ from: env.SMTP_FROM, to, subject, html })
  return { delivered: true }
}

function twoFactorHtml(name: string, code: string): string {
  return `
  <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;color:#0f172a">
    <div style="font-size:20px;font-weight:700;color:#17254a;margin-bottom:24px">MM Gestão Médica</div>
    <h1 style="font-size:22px;margin:0 0 12px">Seu código de acesso</h1>
    <p style="font-size:14px;line-height:1.6;color:#475569">
      Olá, ${name}. Use o código abaixo para concluir seu acesso à plataforma.
      Ele vale por 10 minutos e só pode ser usado uma vez.
    </p>
    <p style="margin:28px 0;font-size:32px;font-weight:700;letter-spacing:8px;color:#17254a">${code}</p>
    <p style="font-size:12px;color:#94a3b8">
      Se você não tentou entrar agora, ignore este e-mail e avise o administrador.
    </p>
  </div>`
}

/** Envia o código de verificação em duas etapas (6 dígitos). */
export async function send2faEmail(
  to: string,
  name: string,
  code: string,
): Promise<{ delivered: boolean }> {
  const subject = `${code} é seu código de acesso — MM Gestão Médica`
  const html = twoFactorHtml(name, code)

  if (hasResend()) {
    await sendWithResend(to, subject, html)
    return { delivered: true }
  }

  const transport = getTransport()

  if (!transport) {
    // Sem provedor configurado: em desenvolvimento o código aparece no log e na resposta.
    if (!isProduction) {
      console.log(`[2FA] ${to} -> ${code}`)
    }
    return { delivered: false }
  }

  await transport.sendMail({ from: env.SMTP_FROM, to, subject, html })
  return { delivered: true }
}
