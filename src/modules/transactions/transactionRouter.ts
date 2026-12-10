import express from 'express'
import TransactionController from './transactionController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { requirePlanResource } from '../plans/planAccessService.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)
router.use(requirePlanResource('transactions'))

router.get('/', asyncHandler(TransactionController.list))
router.post('/', asyncHandler(TransactionController.create))
router.post('/batch', asyncHandler(TransactionController.createBatch))
router.put('/:transactionId', asyncHandler(TransactionController.update))
router.patch('/:transactionId/status', asyncHandler(TransactionController.updateStatus))
router.delete('/:transactionId', asyncHandler(TransactionController.remove))

export default router
