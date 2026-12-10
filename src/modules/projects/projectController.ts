import type { Request, Response } from 'express'
import tb_projects from '../../domain/schemas/tb_projects.ts'
import tb_tasks from '../../domain/schemas/tb_tasks.ts'
import { authUserId, num, sendData, sendError, str } from '../../helpers/http.ts'

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

interface TaskRecord {
  id: string
}

export default class ProjectController {
  static async list(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const [projects, tasks] = await Promise.all([
      tb_projects.find({ userId }).sort({ createdAt: 1 }).lean(),
      tb_tasks.find({ userId }).sort({ status: 1, position: 1, createdAt: 1 }).lean(),
    ])

    const tasksByProject = new Map<string, unknown[]>()
    for (const task of tasks as unknown as Array<{ projectId: string }>) {
      const list = tasksByProject.get(task.projectId) ?? []
      list.push(task)
      tasksByProject.set(task.projectId, list)
    }

    const data = (projects as unknown as Array<{ id: string }>).map((project) => ({
      ...project,
      tasks: tasksByProject.get(project.id) ?? [],
    }))

    return sendData(res, data)
  }

  static async create(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const title = str(req.body['title'])
    if (title.length < 2) return sendError(res, 400, 'Informe o nome do projeto.')

    const created = await tb_projects.create({
      userId,
      title,
      description: str(req.body['description']) || null,
      goalId: str(req.body['goalId']) || null,
    })

    return sendData(res, { ...created.toObject(), tasks: [] }, 201)
  }

  static async update(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const projectId = str(req.params['projectId'])
    const title = str(req.body['title'])
    if (title.length < 2) return sendError(res, 400, 'Informe o nome do projeto.')

    const updated = await tb_projects
      .findOneAndUpdate(
        { id: projectId, userId },
        {
          $set: {
            title,
            description: str(req.body['description']) || null,
            goalId: str(req.body['goalId']) || null,
          },
        },
        { new: true },
      )
      .lean()

    if (!updated) return sendError(res, 404, 'Projeto não encontrado.')

    const tasks = await tb_tasks.find({ projectId, userId }).sort({ status: 1, position: 1 }).lean()
    return sendData(res, { ...updated, tasks })
  }

  static async remove(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const projectId = str(req.params['projectId'])
    const removed = await tb_projects.findOneAndDelete({ id: projectId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Projeto não encontrado.')

    await tb_tasks.deleteMany({ projectId, userId })
    return sendData(res, { message: 'Projeto removido.' })
  }

  static async createTask(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const projectId = str(req.params['projectId'])
    const project = await tb_projects.findOne({ id: projectId, userId }).lean()
    if (!project) return sendError(res, 404, 'Projeto não encontrado.')

    const title = str(req.body['title'])
    if (title.length < 2) return sendError(res, 400, 'Informe o nome da tarefa.')

    const status = str(req.body['status']) || 'todo'
    if (!['todo', 'doing', 'done'].includes(status)) return sendError(res, 400, 'Status inválido.')

    const position = num(req.body['position'])
    const created = await tb_tasks.create({
      userId,
      projectId,
      title,
      status: status as 'todo' | 'doing' | 'done',
      position: Number.isFinite(position) ? position : 0,
      dueDate: parseDate(req.body['dueDate']),
    })

    return sendData(res, created.toObject(), 201)
  }

  static async updateTask(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const projectId = str(req.params['projectId'])
    const taskId = str(req.params['taskId'])

    const found = (await tb_tasks.findOne({ id: taskId, projectId, userId }).lean()) as
      | (TaskRecord & Record<string, unknown>)
      | null
    if (!found) return sendError(res, 404, 'Tarefa não encontrada.')

    const title = str(req.body['title']) || String(found['title'] ?? '')
    const status = str(req.body['status']) || String(found['status'] ?? 'todo')
    if (title.length < 2) return sendError(res, 400, 'Informe o nome da tarefa.')
    if (!['todo', 'doing', 'done'].includes(status)) return sendError(res, 400, 'Status inválido.')

    const position = num(req.body['position'])
    const hasDueDate = Object.prototype.hasOwnProperty.call(req.body, 'dueDate')

    const updated = await tb_tasks
      .findOneAndUpdate(
        { id: taskId, projectId, userId },
        {
          $set: {
            title,
            status,
            position: Number.isFinite(position) ? position : Number(found['position'] ?? 0),
            ...(hasDueDate ? { dueDate: parseDate(req.body['dueDate']) } : {}),
          },
        },
        { new: true },
      )
      .lean()

    return sendData(res, updated)
  }

  static async removeTask(req: Request, res: Response): Promise<Response> {
    const userId = authUserId(req)
    if (!userId) return sendError(res, 401, 'Sessão inválida.')

    const projectId = str(req.params['projectId'])
    const taskId = str(req.params['taskId'])
    const removed = await tb_tasks.findOneAndDelete({ id: taskId, projectId, userId }).lean()
    if (!removed) return sendError(res, 404, 'Tarefa não encontrada.')

    return sendData(res, { message: 'Tarefa removida.' })
  }
}
