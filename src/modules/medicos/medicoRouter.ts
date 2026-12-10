import express from 'express'
import MedicoController from './medicoController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(MedicoController.list))
router.post('/', asyncHandler(MedicoController.create))
router.put('/:medicoId', asyncHandler(MedicoController.update))
router.delete('/:medicoId', requireRole('admin', 'user'), asyncHandler(MedicoController.remove))

export default router
