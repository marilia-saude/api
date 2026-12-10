import express from 'express'
import ProjectController from './projectController.ts'
import { authMiddleware } from '../../middleware/auth.middleware.ts'
import { requirePlanResource } from '../plans/planAccessService.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)
router.use(requirePlanResource('projects'))

router.get('/', asyncHandler(ProjectController.list))
router.post('/', asyncHandler(ProjectController.create))
router.put('/:projectId', asyncHandler(ProjectController.update))
router.delete('/:projectId', asyncHandler(ProjectController.remove))

router.post('/:projectId/tasks', asyncHandler(ProjectController.createTask))
router.put('/:projectId/tasks/:taskId', asyncHandler(ProjectController.updateTask))
router.delete('/:projectId/tasks/:taskId', asyncHandler(ProjectController.removeTask))

export default router
