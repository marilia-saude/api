import express from 'express'
import FinanceiroController from './financeiroController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'
const router = express.Router()
router.use(authMiddleware, requireRole('admin', 'user'))
router.get('/', asyncHandler(FinanceiroController.list))
router.get('/resumo', asyncHandler(FinanceiroController.resumo))
router.post('/', asyncHandler(FinanceiroController.create))
router.put('/:lancamentoId', asyncHandler(FinanceiroController.update))
router.patch('/:lancamentoId/status', asyncHandler(FinanceiroController.setStatus))
router.delete('/:lancamentoId', requireRole('admin', 'user'), asyncHandler(FinanceiroController.remove))
export default router
