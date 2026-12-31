import express from 'express'
import RelatorioController from './relatorioController.ts'
import { authMiddleware, requireAdmin, requireRole } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()
router.use(authMiddleware)
// Relatórios são do secretariado/gestão; o médico não acessa relatórios gerais.
router.use(requireRole('admin', 'user'))
router.get('/opcoes', asyncHandler(RelatorioController.opcoes))
router.get('/cirurgia/:cirurgiaId', asyncHandler(RelatorioController.porCirurgia))
router.get('/', asyncHandler(RelatorioController.list))
router.post('/gerar', asyncHandler(RelatorioController.gerar))
router.post('/', requireRole('admin', 'user'), asyncHandler(RelatorioController.create))
router.get('/:relatorioId', asyncHandler(RelatorioController.get))
router.delete('/:relatorioId', requireAdmin, asyncHandler(RelatorioController.remove))
export default router
