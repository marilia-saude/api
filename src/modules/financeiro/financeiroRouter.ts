import express from 'express'
import FinanceiroController from './financeiroController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'
const router = express.Router()
router.use(authMiddleware)
router.get('/', asyncHandler(FinanceiroController.list))
router.get('/resumo', asyncHandler(FinanceiroController.resumo))
router.post('/', asyncHandler(FinanceiroController.create))
router.patch('/:lancamentoId/status', asyncHandler(FinanceiroController.setStatus))
router.delete('/:lancamentoId', asyncHandler(FinanceiroController.remove))
export default router
