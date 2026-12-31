import express from 'express'
import AutorizacaoController from './autorizacaoController.ts'
import { authMiddleware, requireAdmin, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()
router.use(authMiddleware)
router.get('/', asyncHandler(AutorizacaoController.list))
router.post('/', requireRole('admin', 'user', 'assistent'), asyncHandler(AutorizacaoController.create))
router.patch('/:autorizacaoId/status', requireRole('admin', 'user', 'assistent'), asyncHandler(AutorizacaoController.setStatus))
router.delete('/:autorizacaoId', requireAdmin, asyncHandler(AutorizacaoController.remove))
export default router
