import express from 'express'
import FinanceiroController from './financeiroController.ts'
import { authMiddleware, requireAdmin } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'
const router = express.Router()
// Financeiro é exclusivo do administrador (espelha a rota /financeiro do FRONT).
router.use(authMiddleware, requireAdmin)
router.get('/', asyncHandler(FinanceiroController.list))
router.get('/resumo', asyncHandler(FinanceiroController.resumo))
router.post('/', asyncHandler(FinanceiroController.create))
router.put('/:lancamentoId', asyncHandler(FinanceiroController.update))
router.patch('/:lancamentoId/status', asyncHandler(FinanceiroController.setStatus))
router.delete('/:lancamentoId', asyncHandler(FinanceiroController.remove))
export default router
