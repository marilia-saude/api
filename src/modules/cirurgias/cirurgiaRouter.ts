import express from 'express'
import CirurgiaController from './cirurgiaController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(CirurgiaController.list))
router.get('/pipeline', asyncHandler(CirurgiaController.pipeline))
router.post('/', asyncHandler(CirurgiaController.create))
router.patch('/:cirurgiaId/avancar', asyncHandler(CirurgiaController.advance))
router.put('/:cirurgiaId', asyncHandler(CirurgiaController.update))
router.delete('/:cirurgiaId', requireRole('admin', 'user'), asyncHandler(CirurgiaController.remove))

export default router
