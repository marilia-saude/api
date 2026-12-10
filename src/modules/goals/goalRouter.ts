import express from 'express'
import GoalController from './goalController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { requirePlanResource } from '../plans/planAccessService.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)
router.use(requirePlanResource('goals'))

router.get('/', asyncHandler(GoalController.list))
router.post('/', asyncHandler(GoalController.create))
router.put('/:goalId', asyncHandler(GoalController.update))
router.delete('/:goalId', asyncHandler(GoalController.remove))

export default router
