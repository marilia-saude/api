import express from 'express'
import RelatorioController from './relatorioController.ts'
import { authMiddleware, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()
router.use(authMiddleware)
router.get('/opcoes', asyncHandler(RelatorioController.opcoes))
router.get('/cirurgia/:cirurgiaId', asyncHandler(RelatorioController.porCirurgia))
router.get('/', asyncHandler(RelatorioController.list))
router.post('/gerar', asyncHandler(RelatorioController.gerar))
router.post('/', requireRole('admin', 'user'), asyncHandler(RelatorioController.create))
router.get('/:relatorioId', asyncHandler(RelatorioController.get))
router.delete('/:relatorioId', requireRole('admin', 'user'), asyncHandler(RelatorioController.remove))
export default router
