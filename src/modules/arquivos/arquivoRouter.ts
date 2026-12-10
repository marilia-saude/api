import express from 'express'
import ArquivoController from './arquivoController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(ArquivoController.list))
router.post('/', asyncHandler(ArquivoController.upload))
router.put('/', asyncHandler(ArquivoController.update))
router.delete('/', asyncHandler(ArquivoController.remove))

export default router
