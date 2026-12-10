import express from 'express'
import PacienteController from './pacienteController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(PacienteController.list))
router.post('/', asyncHandler(PacienteController.create))
router.put('/:pacienteId', asyncHandler(PacienteController.update))
router.delete('/:pacienteId', requireRole('admin', 'user'), asyncHandler(PacienteController.remove))

export default router
