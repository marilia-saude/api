import express from 'express'
import OpmeController from './opmeController.ts'
import { authMiddleware, requireAdmin, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'
const router = express.Router()
router.use(authMiddleware)
router.get('/', asyncHandler(OpmeController.list))
router.post('/', requireRole('admin', 'user', 'assistent'), asyncHandler(OpmeController.create))
router.patch('/:opmeId/status', requireRole('admin', 'user', 'assistent'), asyncHandler(OpmeController.setStatus))
router.delete('/:opmeId', requireAdmin, asyncHandler(OpmeController.remove))
export default router
