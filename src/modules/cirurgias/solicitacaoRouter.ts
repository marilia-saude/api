import express from 'express'
import SolicitacaoController from './solicitacaoController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

// Médico acessa somente as próprias solicitações (filtro de escopo no controller).
router.get('/solicitacoes', asyncHandler(SolicitacaoController.list))
router.get('/solicitacoes/resumo', asyncHandler(SolicitacaoController.resumo))
// Realizadas e cobrança são exclusivas de admin e operador (assistent e médico não acessam).
router.get('/realizadas', requireRole('admin', 'user'), asyncHandler(SolicitacaoController.realizadas))
router.get('/realizadas/resumo', requireRole('admin', 'user'), asyncHandler(SolicitacaoController.resumoRealizadas))
router.patch('/:cirurgiaId/solicitacao', requireRole('admin', 'user', 'assistent'), asyncHandler(SolicitacaoController.avancar))
router.patch('/:cirurgiaId/cobranca', requireRole('admin', 'user'), asyncHandler(SolicitacaoController.cobranca))

export default router
