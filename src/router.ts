import express from 'express'
import AuthRouter from './modules/auth/authRouter.ts'
import UserRouter from './modules/users/userRouter.ts'
import CatalogRouter from './modules/catalog/catalogRouter.ts'
import OrderRouter from './modules/orders/orderRouter.ts'
import IntegrationRouter from './modules/integrations/integrationRouter.ts'
import ExportRouter from './modules/export/exportRouter.ts'
import PaymentWebhookRouter from './modules/webhooks/paymentWebhookRouter.ts'
import PlanRouter from './modules/plans/planRouter.ts'
import MedicoRouter from './modules/medicos/medicoRouter.ts'
import PacienteRouter from './modules/pacientes/pacienteRouter.ts'
import CirurgiaRouter from './modules/cirurgias/cirurgiaRouter.ts'
import SolicitacaoRouter from './modules/cirurgias/solicitacaoRouter.ts'
import EvolucaoRouter from './modules/cirurgias/evolucaoRouter.ts'
import AutorizacaoRouter from './modules/autorizacoes/autorizacaoRouter.ts'
import OpmeRouter from './modules/opme/opmeRouter.ts'
import AgendaRouter from './modules/agenda/agendaRouter.ts'
import BloqueioRouter from './modules/agenda/bloqueioRouter.ts'
import FinanceiroRouter from './modules/financeiro/financeiroRouter.ts'
import RelatorioRouter from './modules/relatorios/relatorioRouter.ts'
import ArquivoRouter from './modules/arquivos/arquivoRouter.ts'

const router = express.Router()

router.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', service: 'MM Gestão Médica API' } })
})

// Infra reutilizada do modelo (auth, usuários, planos, pagamento, integrações, exportação)
router.use('/auth', AuthRouter)
router.use('/users', UserRouter)
router.use('/catalog', CatalogRouter)
router.use('/orders', OrderRouter)
router.use('/integrations', IntegrationRouter)
router.use('/plan', PlanRouter)
router.use('/export', ExportRouter)
router.use('/webhooks/payments', PaymentWebhookRouter)

// Domínio MM Gestão Médica — secretariado e cirurgias
router.use('/medicos', MedicoRouter)
router.use('/pacientes', PacienteRouter)
router.use('/cirurgias/:cirurgiaId/evolucoes', EvolucaoRouter)
router.use('/cirurgias', SolicitacaoRouter)
router.use('/cirurgias', CirurgiaRouter)
router.use('/autorizacoes', AutorizacaoRouter)
router.use('/opme', OpmeRouter)
router.use('/agenda', AgendaRouter)
router.use('/agenda/bloqueios', BloqueioRouter)
router.use('/financeiro', FinanceiroRouter)
router.use('/relatorios', RelatorioRouter)

// Arquivos (Bunny Storage) — enviar / editar / excluir
router.use('/arquivos', ArquivoRouter)

export default router
