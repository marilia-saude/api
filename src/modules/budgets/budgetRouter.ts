import express from 'express'
import BudgetController from './budgetController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { requirePlanResource } from '../plans/planAccessService.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)
router.use(requirePlanResource('budgets'))

router.get('/', asyncHandler(BudgetController.list))
router.post('/', asyncHandler(BudgetController.create))
router.put('/:budgetId', asyncHandler(BudgetController.update))
router.delete('/:budgetId', asyncHandler(BudgetController.remove))

export default router
