import type { Request, Response } from 'express'
import tb_books from '../../domain/schemas/tb_books.ts'
import tb_videos from '../../domain/schemas/tb_videos.ts'
import { num, sendData, sendError, str } from '../../helpers/http.ts'

const VIDEO_TRACKS = ['financas', 'saude', 'estilo']

export default class LibraryController {
  static async listBooks(_req: Request, res: Response): Promise<Response> {
    const books = await tb_books.find({}).sort({ category: 1, title: 1 }).lean()
    return sendData(res, books)
  }

  static async createBook(req: Request, res: Response): Promise<Response> {
    const title = str(req.body['title'])
    const author = str(req.body['author'])
    const pdfUrl = str(req.body['pdfUrl'])

    if (title.length < 2) return sendError(res, 400, 'Informe o título.')
    if (author.length < 2) return sendError(res, 400, 'Informe o autor.')
    if (!/^https?:\/\//i.test(pdfUrl)) return sendError(res, 400, 'Informe um link público válido para o PDF.')

    const created = await tb_books.create({
      title,
      author,
      pdfUrl,
      description: str(req.body['description']) || null,
      category: str(req.body['category']) || 'Desenvolvimento pessoal',
      coverUrl: str(req.body['coverUrl']) || null,
      source: str(req.body['source']) || null,
    })

    return sendData(res, created.toObject(), 201)
  }

  static async updateBook(req: Request, res: Response): Promise<Response> {
    const bookId = str(req.params['bookId'])
    const title = str(req.body['title'])
    const author = str(req.body['author'])
    const pdfUrl = str(req.body['pdfUrl'])

    if (title.length < 2) return sendError(res, 400, 'Informe o título.')
    if (author.length < 2) return sendError(res, 400, 'Informe o autor.')
    if (!/^https?:\/\//i.test(pdfUrl)) return sendError(res, 400, 'Informe um link público válido para o PDF.')

    const updated = await tb_books
      .findOneAndUpdate(
        { id: bookId },
        {
          $set: {
            title,
            author,
            pdfUrl,
            description: str(req.body['description']) || null,
            category: str(req.body['category']) || 'Desenvolvimento pessoal',
            coverUrl: str(req.body['coverUrl']) || null,
            source: str(req.body['source']) || null,
          },
        },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Livro não encontrado.')
    return sendData(res, updated)
  }

  static async removeBook(req: Request, res: Response): Promise<Response> {
    const bookId = str(req.params['bookId'])
    const removed = await tb_books.findOneAndDelete({ id: bookId }).lean()
    if (!removed) return sendError(res, 404, 'Livro não encontrado.')
    return sendData(res, { message: 'Livro removido.' })
  }

  static async listVideos(_req: Request, res: Response): Promise<Response> {
    const videos = await tb_videos.find({}).sort({ track: 1, position: 1, title: 1 }).lean()
    return sendData(res, videos)
  }

  static async createVideo(req: Request, res: Response): Promise<Response> {
    const title = str(req.body['title'])
    const channel = str(req.body['channel'])
    const youtubeId = str(req.body['youtubeId'])
    const track = str(req.body['track']) || 'financas'

    if (title.length < 2) return sendError(res, 400, 'Informe o título.')
    if (channel.length < 2) return sendError(res, 400, 'Informe o canal.')
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(youtubeId)) {
      return sendError(res, 400, 'Informe um ID de vídeo do YouTube válido.')
    }
    if (!VIDEO_TRACKS.includes(track)) return sendError(res, 400, 'Trilha inválida.')

    const position = num(req.body['position'])
    const created = await tb_videos.create({
      title,
      channel,
      youtubeId,
      track: track as 'financas' | 'saude' | 'estilo',
      description: str(req.body['description']) || null,
      position: Number.isFinite(position) ? position : 0,
    })

    return sendData(res, created.toObject(), 201)
  }

  static async updateVideo(req: Request, res: Response): Promise<Response> {
    const videoId = str(req.params['videoId'])
    const title = str(req.body['title'])
    const channel = str(req.body['channel'])
    const youtubeId = str(req.body['youtubeId'])
    const track = str(req.body['track']) || 'financas'

    if (title.length < 2) return sendError(res, 400, 'Informe o título.')
    if (channel.length < 2) return sendError(res, 400, 'Informe o canal.')
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(youtubeId)) {
      return sendError(res, 400, 'Informe um ID de vídeo do YouTube válido.')
    }
    if (!VIDEO_TRACKS.includes(track)) return sendError(res, 400, 'Trilha inválida.')

    const position = num(req.body['position'])
    const updated = await tb_videos
      .findOneAndUpdate(
        { id: videoId },
        {
          $set: {
            title,
            channel,
            youtubeId,
            track,
            description: str(req.body['description']) || null,
            position: Number.isFinite(position) ? position : 0,
          },
        },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Vídeo não encontrado.')
    return sendData(res, updated)
  }

  static async removeVideo(req: Request, res: Response): Promise<Response> {
    const videoId = str(req.params['videoId'])
    const removed = await tb_videos.findOneAndDelete({ id: videoId }).lean()
    if (!removed) return sendError(res, 404, 'Vídeo não encontrado.')
    return sendData(res, { message: 'Vídeo removido.' })
  }
}
