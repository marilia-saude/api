import express from 'express'
import EvolucaoController from './evolucaoController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router({ mergeParams: true })

router.use(authMiddleware)

router.get('/', asyncHandler(EvolucaoController.list))
router.post('/', asyncHandler(EvolucaoController.create))

export default router
