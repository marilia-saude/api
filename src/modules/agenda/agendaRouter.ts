import express from 'express'
import AgendaController from './agendaController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'
const router = express.Router()
router.use(authMiddleware)
router.get('/', asyncHandler(AgendaController.list))
router.post('/', asyncHandler(AgendaController.create))
router.patch('/:agendamentoId/status', asyncHandler(AgendaController.setStatus))
router.delete('/:agendamentoId', requireRole('admin', 'user'), asyncHandler(AgendaController.remove))
export default router
