import express from 'express'
import BloqueioController from './bloqueioController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(BloqueioController.list))
router.post('/', requireRole('admin', 'user'), asyncHandler(BloqueioController.create))
router.delete('/:bloqueioId', requireRole('admin', 'user'), asyncHandler(BloqueioController.remove))

export default router
