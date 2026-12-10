import express from 'express'
import OpmeController from './opmeController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'
const router = express.Router()
router.use(authMiddleware)
router.get('/', asyncHandler(OpmeController.list))
router.post('/', asyncHandler(OpmeController.create))
router.patch('/:opmeId/status', asyncHandler(OpmeController.setStatus))
router.delete('/:opmeId', requireRole('admin', 'user'), asyncHandler(OpmeController.remove))
export default router
