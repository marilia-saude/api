import express from 'express'
import CategoryController from './categoryController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/', asyncHandler(CategoryController.list))
router.post('/', asyncHandler(CategoryController.create))
router.put('/:categoryId', asyncHandler(CategoryController.update))
router.delete('/:categoryId', asyncHandler(CategoryController.remove))

export default router
