import express from 'express'
import SolicitacaoController from './solicitacaoController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/solicitacoes', asyncHandler(SolicitacaoController.list))
router.get('/solicitacoes/resumo', asyncHandler(SolicitacaoController.resumo))
router.get('/realizadas', asyncHandler(SolicitacaoController.realizadas))
router.get('/realizadas/resumo', asyncHandler(SolicitacaoController.resumoRealizadas))
router.patch('/:cirurgiaId/solicitacao', asyncHandler(SolicitacaoController.avancar))
router.patch('/:cirurgiaId/cobranca', asyncHandler(SolicitacaoController.cobranca))

export default router
