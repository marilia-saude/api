import express from 'express'
import AutorizacaoController from './autorizacaoController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()
router.use(authMiddleware)
router.get('/', asyncHandler(AutorizacaoController.list))
router.post('/', asyncHandler(AutorizacaoController.create))
router.patch('/:autorizacaoId/status', asyncHandler(AutorizacaoController.setStatus))
router.delete('/:autorizacaoId', requireRole('admin', 'user'), asyncHandler(AutorizacaoController.remove))
export default router
