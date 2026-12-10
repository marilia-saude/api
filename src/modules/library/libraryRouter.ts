import express from 'express'
import LibraryController from './libraryController.ts'
import { authMiddleware, requireAdmin } from '../../middleware/auth.middleware.ts'
import { requirePlanResource } from '../plans/planAccessService.ts'
import { asyncHandler } from '../../helpers/http.ts'

const router = express.Router()
const admin = [authMiddleware, requireAdmin]

// Leitura liberada por plano (Biblioteca/Vídeos); admin passa sempre.
router.get('/books', authMiddleware, requirePlanResource('library'), asyncHandler(LibraryController.listBooks))
router.post('/books', ...admin, asyncHandler(LibraryController.createBook))
router.put('/books/:bookId', ...admin, asyncHandler(LibraryController.updateBook))
router.delete('/books/:bookId', ...admin, asyncHandler(LibraryController.removeBook))

router.get('/videos', authMiddleware, requirePlanResource('videos'), asyncHandler(LibraryController.listVideos))
router.post('/videos', ...admin, asyncHandler(LibraryController.createVideo))
router.put('/videos/:videoId', ...admin, asyncHandler(LibraryController.updateVideo))
router.delete('/videos/:videoId', ...admin, asyncHandler(LibraryController.removeVideo))

export default router
