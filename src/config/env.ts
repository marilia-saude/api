import dotenv from 'dotenv'

dotenv.config()

function bool(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

const SMTP_PORT = Number(process.env['SMTP_PORT']) || 587

export const env = {
  PORT: Number(process.env['PORT']) || 2222,
  ENVIRONMENT: process.env['ENVIRONMENT'] || 'DEVELOP',
  JWT_KEY: process.env['JWT_KEY'] || '',
  JWT_EXPIRES_IN: process.env['JWT_EXPIRES_IN'] || '7d',

  MONGO_URI: process.env['MONGO_URI'] || '',
  MONGO_USER: process.env['MONGO_USER'] || '',
  MONGO_PASSWORD: process.env['MONGO_PASSWORD'] || '',
  MONGO_URL: process.env['MONGO_URL'] || '',
  MONGO_ENVIRONMENT: process.env['MONGO_ENVIRONMENT'] || 'mm_gestao_medica',

  APP_URL:
    process.env['FRONT_URL'] || process.env['APP_URL'] || 'http://localhost:5173',
  CORS_ORIGINS: process.env['CORS_ORIGINS'] || process.env['FRONT_URL'] || '',

  // Segredo compartilhado com o gateway de pagamento (header x-webhook-secret
  // ou campo `secret` no corpo, como a Cakto envia).
  PAYMENT_WEBHOOK_SECRET:
    process.env['PAYMENT_WEBHOOK_SECRET'] || process.env['WEBHOOK_CAKTO_PASS'] || '',

  // IDs dos produtos da Cakto que dão direito a cada plano (opcional).
  // Sem eles, o plano é reconhecido pelo nome do produto/oferta.
  CAKTO_PRODUCT_BASIC_ID: process.env['CAKTO_PRODUCT_BASIC_ID'] || '',
  CAKTO_PRODUCT_PRO_ID: process.env['CAKTO_PRODUCT_PRO_ID'] || '',

  // E-mails que sempre recebem o tipo admin (lista separada por vírgula).
  // Cadastro público nunca cria admin: a promoção só acontece por esta lista.
  // PERSONALIZAR: troque pelos e-mails da equipe MM Gestão Médica.
  ADMIN_EMAILS: process.env['ADMIN_EMAILS'] || '',
  // Quando true, qualquer admin fora de ADMIN_EMAILS volta a ser usuário comum.
  ADMIN_STRICT: bool(process.env['ADMIN_STRICT'], false),

  EMAIL_PROVIDER: (process.env['EMAIL_PROVIDER'] || '').toLowerCase(),
  RESEND_API_KEY: process.env['RESEND_API_KEY'] || '',
  EMAIL_FROM: process.env['EMAIL_FROM'] || 'MM Gestão Médica <no-reply@mmgestao.com.br>',

  SMTP_HOST: process.env['SMTP_HOST'] || '',
  SMTP_PORT,
  SMTP_USERNAME: process.env['SMTP_USERNAME'] || '',
  SMTP_PASSWORD: process.env['SMTP_PASSWORD'] || '',
  SMTP_FROM: process.env['SMTP_FROM'] || process.env['EMAIL_FROM'] || 'MM Gestão Médica <no-reply@mmgestao.com.br>',
  SMTP_SECURE: bool(process.env['SMTP_SECURE'], SMTP_PORT === 465),

  // Bunny Storage (arquivos) — PERSONALIZAR quando for usar.
  // STORAGE_ZONE: nome da Storage Zone criada no painel da Bunny.
  // API_KEY: senha da Storage Zone (FTP & API Password).
  // REGION: vazio = storage.bunnycdn.com (Falkenstein). Ex.: br, de, ny, la, sg, uk, se, etc.
  // PULL_ZONE: base pública do CDN (Pull Zone), ex.: https://mm-cdn.b-cdn.net
  BUNNY_STORAGE_ZONE: process.env['BUNNY_STORAGE_ZONE'] || '',
  BUNNY_API_KEY: process.env['BUNNY_API_KEY'] || '',
  BUNNY_REGION: process.env['BUNNY_REGION'] || '',
  BUNNY_PULL_ZONE: (process.env['BUNNY_PULL_ZONE'] || '').replace(/\/$/, ''),
  // Pasta raiz dentro da zone (ex.: mm). Vazio = raiz.
  BUNNY_BASE_PATH: (process.env['BUNNY_BASE_PATH'] || '').replace(/^\/+|\/+$/g, ''),
}

export const isProduction = env.ENVIRONMENT === 'PRODUCTION'

if (isProduction && !env.JWT_KEY) {
  throw new Error('JWT_KEY é obrigatório quando ENVIRONMENT=PRODUCTION')
}
