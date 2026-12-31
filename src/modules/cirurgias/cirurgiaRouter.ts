import express from 'express'
import CirurgiaController from './cirurgiaController.ts'
import { authMiddleware, requireAdmin, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(CirurgiaController.list))
router.get('/pipeline', asyncHandler(CirurgiaController.pipeline))
router.get('/sugestoes', asyncHandler(CirurgiaController.sugestoes))
router.get('/:cirurgiaId', asyncHandler(CirurgiaController.get))
router.post('/', asyncHandler(CirurgiaController.create))
// Médico trabalha no formulário da própria cirurgia, não no avanço de etapas.
router.patch('/:cirurgiaId/avancar', requireRole('admin', 'user', 'assistent'), asyncHandler(CirurgiaController.advance))
router.put('/:cirurgiaId', asyncHandler(CirurgiaController.update))
// Exclusão de registros: somente administrador.
router.delete('/:cirurgiaId', requireAdmin, asyncHandler(CirurgiaController.remove))

export default router
