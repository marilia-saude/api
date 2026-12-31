import express from 'express'
import ArquivoController from './arquivoController.ts'
import { authMiddleware, requireAdmin } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(ArquivoController.list))
router.post('/', asyncHandler(ArquivoController.upload))
router.get('/:id/download', asyncHandler(ArquivoController.download))
router.get('/:id', asyncHandler(ArquivoController.get))
router.put('/:id', asyncHandler(ArquivoController.update))
router.patch('/:id', asyncHandler(ArquivoController.update))
// Exclusão de registros: somente administrador.
router.delete('/:id', requireAdmin, asyncHandler(ArquivoController.remove))

export default router
