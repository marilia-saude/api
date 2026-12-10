import express from 'express'
import IntegrationController from './integrationController.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()

router.get('/selic', asyncHandler(IntegrationController.selic))
router.get('/cdi', asyncHandler(IntegrationController.cdi))
router.get('/ipca', asyncHandler(IntegrationController.ipca))
router.get('/currency', asyncHandler(IntegrationController.currency))
router.get('/holidays/:year', asyncHandler(IntegrationController.holidays))

export default router
