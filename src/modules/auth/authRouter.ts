import express from 'express'
import AuthController from './authController.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.post('/register', asyncHandler(AuthController.register))
router.post('/login', asyncHandler(AuthController.login))
router.post('/login/2fa', asyncHandler(AuthController.login2fa))
router.post('/verify-email', asyncHandler(AuthController.verifyEmail))
router.post('/resend-verification', asyncHandler(AuthController.resendVerification))
router.post('/forgot-password', asyncHandler(AuthController.forgotPassword))
router.post('/reset-password', asyncHandler(AuthController.resetPassword))

export default router
