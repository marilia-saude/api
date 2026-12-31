import express from 'express'
import UserController from './userController.ts'
import { authMiddleware, requireAdmin } from '../../middleware/auth.middleware.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.use(authMiddleware)

router.get('/me', asyncHandler(UserController.me))
router.put('/me', asyncHandler(UserController.updateMe))
router.put('/me/password', asyncHandler(UserController.updatePassword))
router.delete('/me', requireAdmin, asyncHandler(UserController.deleteMe))

router.get('/', requireAdmin, asyncHandler(UserController.listAll))
router.post('/', requireAdmin, asyncHandler(UserController.create))
router.put('/:userId', requireAdmin, asyncHandler(UserController.update))
router.patch('/:userId/password', requireAdmin, asyncHandler(UserController.setPassword))
router.patch('/:userId/plan', requireAdmin, asyncHandler(UserController.setPlan))
router.patch('/:userId/status', requireAdmin, asyncHandler(UserController.setStatus))
router.get('/:userId/devices', requireAdmin, asyncHandler(UserController.listDevices))
router.patch('/:userId/devices/:deviceId', requireAdmin, asyncHandler(UserController.updateDevice))

export default router
