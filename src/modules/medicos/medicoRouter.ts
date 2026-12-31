import express from 'express'
import MedicoController from './medicoController.ts'
import { authMiddleware, requireAdmin, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', requireRole('admin', 'user', 'assistent'), asyncHandler(MedicoController.list))
router.post('/', requireRole('admin', 'user', 'assistent'), asyncHandler(MedicoController.create))
router.put('/:medicoId', requireRole('admin', 'user', 'assistent'), asyncHandler(MedicoController.update))
router.delete('/:medicoId', requireAdmin, asyncHandler(MedicoController.remove))

export default router
