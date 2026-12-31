/**
 * Teste de integração REAL do fluxo de arquivos:
 * MongoDB (dev) + Bunny Storage + HTTP na própria API Express.
 *
 * Uso (dentro de API/):
 *   npx tsx scripts/testar-arquivos.ts
 *
 * Cria usuário/médico/paciente temporários, faz upload real na Bunny,
 * testa busca/filtros/download/edição/movimentação/exclusão e limpa tudo.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import jwt from 'jsonwebtoken'

interface ApiResult {
  status: number
  headers: Headers
  body: any
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

async function main(): Promise<void> {
  // Evita que server.ts abra listener automático; o teste abre em porta efêmera.
  process.env['VERCEL'] = '1'

  const [{ default: app }, mongooseModule, envModule, usersModule, medicosModule, pacientesModule, arquivosModule, devicesModule, bunny, http] =
    await Promise.all([
      import('../src/server.ts'),
      import('../src/providers/mongoose.ts'),
      import('../src/config/env.ts'),
      import('../src/domain/schemas/tb_users.ts'),
      import('../src/domain/schemas/tb_medicos.ts'),
      import('../src/domain/schemas/tb_pacientes.ts'),
      import('../src/domain/schemas/tb_arquivos.ts'),
      import('../src/domain/schemas/tb_devices.ts'),
      import('../src/providers/bunny.ts'),
      import('node:http'),
    ])

  const { connectDB, mongoose } = mongooseModule
  const { env } = envModule
  const tb_users = usersModule.default
  const tb_medicos = medicosModule.default
  const tb_pacientes = pacientesModule.default
  const tb_arquivos = arquivosModule.default
  const tb_devices = devicesModule.default

  assert.ok(bunny.isBunnyConfigured(), 'Bunny precisa estar configurada no .env')
  assert.equal(bunny.isBunnyConfigured(), true)
  assert.equal(
    bunny.normalizeStorageEndpoint('https://bunnycdn.com/marialia-saude/'),
    'https://storage.bunnycdn.com',
  )
  assert.equal(
    bunny.normalizeStorageEndpoint('https://storage.bunnycdn.com/'),
    'https://storage.bunnycdn.com',
  )

  const server: Server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const baseUrl = `http://127.0.0.1:${port}/api/v1`

  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const userIds: string[] = []
  const createdPaths = new Set<string>()
  let medicoId = ''
  let pacienteId = ''
  let arquivoId = ''

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    token: string | null = null,
  ): Promise<ApiResult> => {
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const contentType = response.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      return { status: response.status, headers: response.headers, body: await response.json() }
    }
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    }
  }

  try {
    await connectDB()

    const makeUser = async (suffix: string) => {
      const user = await tb_users.create({
        id: randomUUID(),
        name: `Teste Arquivos ${suffix}`,
        email: `teste.arquivos.${suffix}.${stamp}@example.com`,
        passwordHash: 'invalido-teste',
        type: 'admin',
        status: 'active',
        emailVerified: true,
        plan: 'pro',
      })
      userIds.push(user.id)
      const deviceId = randomUUID()
      await tb_devices.create({
        id: randomUUID(),
        userId: user.id,
        userAccountId: user.id,
        deviceId,
        name: 'Dispositivo de teste',
        status: 'authorized',
        authorizedAt: new Date(),
        authorizedBy: user.id,
      })
      const token = jwt.sign({ sub: user.id, type: 'admin', did: deviceId }, env.JWT_KEY, { expiresIn: '1h' })
      return { user, token }
    }

    const { user, token } = await makeUser('principal')
    const { token: otherToken } = await makeUser('outro')

    const medico = await tb_medicos.create({
      userId: user.id,
      nome: 'Dra. Marília Teste',
      crm: `CRM-${stamp}`,
      uf: 'SP',
      especialidade: 'Clínica Médica',
    })
    const paciente = await tb_pacientes.create({
      userId: user.id,
      nome: 'Paciente Teste Arquivos',
      convenio: 'Convênio Teste',
      medicoId: medico.id,
    })
    medicoId = medico.id
    pacienteId = paciente.id

    const fileContent = Buffer.from(
      `%PDF-1.4\n% teste de integracao ${stamp}\nconteudo original do arquivo\n%%EOF\n`,
      'utf8',
    )
    const uploadBody = {
      base64: fileContent.toString('base64'),
      contentType: 'application/pdf',
      nomeOriginal: 'Exame de Sangue.PDF',
      tipo: 'exame',
      medicoId: medico.id,
      pacienteId: paciente.id,
      prontuarioId: 'pront-teste-001',
      hospital: 'Hospital São Lucas — Teste',
      data: '2026-12-22',
      observacoes: 'observação inicial',
    }

    console.log('1) Enviando arquivo real para a Bunny...')
    const uploadRes = await request('POST', '/arquivos', uploadBody, token)
    assert.equal(uploadRes.status, 201, JSON.stringify(uploadRes.body))
    const file = uploadRes.body.data
    arquivoId = file.id
    createdPaths.add(file.path)

    assert.match(file.id, /^[A-Za-z0-9]{16}$/)
    assert.equal(file.ambiente, 'DEVELOP')
    assert.equal(file.extensao, 'pdf')
    assert.equal(file.nomeOriginal, 'Exame de Sangue.PDF')
    assert.equal(file.path, `DEVELOP/${medico.id}/${paciente.id}/${file.id}.pdf`)
    assert.equal(file.cdnUrl, `${bunny.normalizeCdnBase()}/${file.path}`)
    assert.equal(file.directUrl, `${bunny.normalizeStorageEndpoint()}/${env.BUNNY_STORAGE_ZONE}/${file.path}`)
    assert.equal(file.tamanho, fileContent.length)
    console.log('   OK:', { id: file.id, path: file.path, cdnUrl: file.cdnUrl })

    console.log('2) Conferindo objeto na Bunny (URL direta) e no CDN...')
    const directRes = await fetch(file.directUrl, {
      headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD },
    })
    assert.equal(directRes.status, 200)
    assert.deepEqual(Buffer.from(await directRes.arrayBuffer()), fileContent)

    const cdnRes = await fetch(file.cdnUrl)
    assert.equal(cdnRes.status, 200, `CDN respondeu ${cdnRes.status} em ${file.cdnUrl}`)
    assert.deepEqual(Buffer.from(await cdnRes.arrayBuffer()), fileContent)
    console.log('   OK: Storage API e CDN entregaram os bytes corretos.')

    console.log('3) Testando buscas e filtros...')
    const checkList = async (query: Record<string, string>, expected: boolean) => {
      const res = await request('GET', `/arquivos${qs(query)}`, undefined, token)
      assert.equal(res.status, 200, JSON.stringify(res.body))
      const found = (res.body.data as Array<{ id: string }>).some((item) => item.id === file.id)
      assert.equal(found, expected, `Filtro ${JSON.stringify(query)} deveria retornar ${expected}`)
    }
    await checkList({ medicoId: medico.id }, true)
    await checkList({ pacienteId: paciente.id }, true)
    await checkList({ hospital: 'são lucas' }, true)
    await checkList({ tipo: 'EXAME' }, true)
    await checkList({ prontuarioId: 'pront-teste-001' }, true)
    await checkList({ dataInicio: '2026-12-22', dataFim: '2026-12-22' }, true)
    await checkList({ dataInicio: '2026-12-23' }, false)
    await checkList({ dataFim: '2026-12-21' }, false)
    await checkList({ medico: 'marília' }, true)
    await checkList({ paciente: 'Paciente Teste' }, true)
    await checkList({ search: 'sangue' }, true)
    await checkList({ ambiente: 'DEVELOP' }, true)
    await checkList({ ambiente: 'PRODUCTION' }, false)
    console.log('   OK: filtros por médico, paciente, hospital, datas, tipo, prontuário e busca textual.')

    console.log('4) Testando isolamento entre usuários...')
    const otherList = await request('GET', `/arquivos${qs({ medicoId: medico.id })}`, undefined, otherToken)
    assert.equal(otherList.status, 200)
    assert.equal((otherList.body.data as unknown[]).length, 0)
    const otherGet = await request('GET', `/arquivos/${file.id}`, undefined, otherToken)
    assert.equal(otherGet.status, 404)
    const noAuth = await request('GET', `/arquivos/${file.id}`, undefined, null)
    assert.equal(noAuth.status, 401)
    console.log('   OK: outro usuário não enxerga o arquivo e rota exige autenticação.')

    console.log('5) Testando metadados (GET /:id) e download pelo servidor...')
    const getRes = await request('GET', `/arquivos/${file.id}`, undefined, token)
    assert.equal(getRes.status, 200)
    assert.equal(getRes.body.data.hospital, 'Hospital São Lucas — Teste')
    const downloadRes = await request('GET', `/arquivos/${file.id}/download`, undefined, token)
    assert.equal(downloadRes.status, 200)
    assert.deepEqual(downloadRes.body as Buffer, fileContent)
    assert.match(downloadRes.headers.get('content-disposition') || '', /attachment;/)
    console.log('   OK: download com Content-Disposition e bytes idênticos.')

    console.log('6) Testando edição de metadados...')
    const metaRes = await request(
      'PATCH',
      `/arquivos/${file.id}`,
      {
        tipo: 'laudo',
        hospital: 'Hospital Atualizado',
        data: '2026-11-15',
        observacoes: 'observação atualizada',
        prontuarioId: 'pront-atualizado-2',
      },
      token,
    )
    assert.equal(metaRes.status, 200, JSON.stringify(metaRes.body))
    assert.equal(metaRes.body.data.tipo, 'laudo')
    assert.equal(metaRes.body.data.hospital, 'Hospital Atualizado')
    assert.equal(metaRes.body.data.prontuarioId, 'pront-atualizado-2')
    assert.equal(metaRes.body.data.observacoes, 'observação atualizada')
    assert.equal(metaRes.body.data.data.slice(0, 10), '2026-11-15')
    console.log('   OK: metadados atualizados.')

    console.log('7) Testando troca de extensão (move do objeto na Bunny)...')
    const oldDirectUrl = metaRes.body.data.directUrl
    const moveRes = await request(
      'PUT',
      `/arquivos/${file.id}`,
      { nomeOriginal: 'arquivo renomeado.txt' },
      token,
    )
    assert.equal(moveRes.status, 200, JSON.stringify(moveRes.body))
    const moved = moveRes.body.data
    createdPaths.add(moved.path)
    assert.equal(moved.extensao, 'txt')
    assert.equal(moved.path, `DEVELOP/${medico.id}/${paciente.id}/${file.id}.txt`)
    assert.equal(moved.contentType, 'text/plain')
    const oldCheck = await fetch(oldDirectUrl, { headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD } })
    assert.equal(oldCheck.status, 404)
    const movedCheck = await fetch(moved.directUrl, { headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD } })
    assert.equal(movedCheck.status, 200)
    assert.deepEqual(Buffer.from(await movedCheck.arrayBuffer()), fileContent)
    console.log('   OK: objeto movido para .txt e antigo removido.')

    console.log('8) Testando substituição de conteúdo...')
    const newContent = Buffer.from(`novo conteúdo ${stamp}\nlinha 2\n`, 'utf8')
    const replaceRes = await request(
      'PUT',
      `/arquivos/${file.id}`,
      { base64: newContent.toString('base64'), contentType: 'text/plain', observacoes: 'conteúdo trocado' },
      token,
    )
    assert.equal(replaceRes.status, 200, JSON.stringify(replaceRes.body))
    assert.equal(replaceRes.body.data.tamanho, newContent.length)
    assert.equal(replaceRes.body.data.observacoes, 'conteúdo trocado')
    const downloadNew = await request('GET', `/arquivos/${file.id}/download`, undefined, token)
    assert.equal(downloadNew.status, 200)
    assert.deepEqual(downloadNew.body as Buffer, newContent)
    console.log('   OK: conteúdo substituído no mesmo objeto.')

    console.log('9) Testando validações (médico inexistente e extensão bloqueada)...')
    const badDoctor = await request(
      'POST',
      '/arquivos',
      { ...uploadBody, medicoId: randomUUID() },
      token,
    )
    assert.equal(badDoctor.status, 400)
    const badExt = await request(
      'POST',
      '/arquivos',
      { ...uploadBody, nomeOriginal: 'virus.exe' },
      token,
    )
    assert.equal(badExt.status, 400)
    console.log('   OK: validações responderam 400.')

    console.log('10) Testando exclusão (Bunny + tabela de controle)...')
    const deleteRes = await request('DELETE', `/arquivos/${file.id}`, undefined, token)
    assert.equal(deleteRes.status, 200, JSON.stringify(deleteRes.body))
    createdPaths.delete(moved.path)
    arquivoId = ''
    const afterDelete = await request('GET', `/arquivos/${file.id}`, undefined, token)
    assert.equal(afterDelete.status, 404)
    const gone = await tb_arquivos.exists({ id: file.id, userId: user.id })
    assert.equal(gone, null)
    const bunnyGone = await fetch(moved.directUrl, { headers: { AccessKey: env.BUNNY_STORAGE_PASSWORD } })
    assert.equal(bunnyGone.status, 404)
    console.log('   OK: removido da Bunny e do banco.')

    console.log('\n✅ TODOS OS TESTES DE ARQUIVOS PASSARAM.')
  } finally {
    // Limpeza defensiva: remove qualquer objeto/registro temporário mesmo em falha.
    try {
      for (const userId of userIds) {
        const docs = await tb_arquivos.find({ userId }).lean()
        for (const doc of docs) createdPaths.add(doc.path)
        await tb_arquivos.deleteMany({ userId })
        await tb_pacientes.deleteMany({ userId })
        await tb_medicos.deleteMany({ userId })
        await tb_users.deleteOne({ id: userId })
      }
      for (const path of createdPaths) {
        await bunny.deleteObject(path).catch(() => undefined)
      }
    } catch (error) {
      console.error('Falha na limpeza do teste:', error)
    }
    if (arquivoId) console.error('Arquivo de teste ainda registrado:', arquivoId, medicoId, pacienteId)
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  console.error('\n❌ TESTE DE ARQUIVOS FALHOU:', error)
  process.exit(1)
})
