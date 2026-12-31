/**
 * Teste de integração REAL do lote de pedidos da cliente (2026-12-31):
 * MongoDB (dev) + HTTP na própria API Express.
 *
 * Uso (dentro de API/):
 *   npx tsx scripts/testar-entregas-cliente-31.ts
 *
 * Cobre: verificação em duas etapas + dispositivos autorizados, tenant,
 * usuário tipo médico + vínculo, escopo do médico, prazos em dias úteis,
 * atrasos/liminar/parcial + filtros, exclusão só admin, CRM duplicado
 * normalizado, formulário com obrigatórios reduzidos e isolamento por tenant.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import bcrypt from 'bcrypt'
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

const LOGIN_PASSWORD = 'SenhaForte#31'

async function main(): Promise<void> {
  process.env['VERCEL'] = '1'

  const [
    { default: app },
    mongooseModule,
    envModule,
    usersModule,
    devicesModule,
    medicosModule,
    pacientesModule,
    cirurgiasModule,
    autorizacoesModule,
    opmeModule,
    agendamentosModule,
    bloqueiosModule,
    relatoriosModule,
    evolucoesModule,
    lancamentosModule,
    filesModule,
    filesContentModule,
    prazosModule,
    http,
  ] = await Promise.all([
    import('../src/server.ts'),
    import('../src/providers/mongoose.ts'),
    import('../src/config/env.ts'),
    import('../src/domain/schemas/tb_users.ts'),
    import('../src/domain/schemas/tb_devices.ts'),
    import('../src/domain/schemas/tb_medicos.ts'),
    import('../src/domain/schemas/tb_pacientes.ts'),
    import('../src/domain/schemas/tb_cirurgias.ts'),
    import('../src/domain/schemas/tb_autorizacoes.ts'),
    import('../src/domain/schemas/tb_opme.ts'),
    import('../src/domain/schemas/tb_agendamentos.ts'),
    import('../src/domain/schemas/tb_bloqueios.ts'),
    import('../src/domain/schemas/tb_relatorios.ts'),
    import('../src/domain/schemas/tb_evolucoes.ts'),
    import('../src/domain/schemas/tb_lancamentos.ts'),
    import('../src/domain/schemas/tb_arquivos.ts'),
    import('../src/domain/schemas/tb_arquivos_conteudo.ts'),
    import('../src/helpers/prazos.ts'),
    import('node:http'),
  ])

  const { connectDB, mongoose } = mongooseModule
  const { env } = envModule
  const tb_users = usersModule.default
  const tb_devices = devicesModule.default
  const tb_medicos = medicosModule.default
  const tb_pacientes = pacientesModule.default
  const tb_cirurgias = cirurgiasModule.default
  const tb_autorizacoes = autorizacoesModule.default
  const tb_opme = opmeModule.default
  const tb_agendamentos = agendamentosModule.default
  const tb_bloqueios = bloqueiosModule.default
  const tb_relatorios = relatoriosModule.default
  const tb_evolucoes = evolucoesModule.default
  const tb_lancamentos = lancamentosModule.default
  const tb_arquivos = filesModule.default
  const tb_arquivos_conteudo = filesContentModule.default
  const { addBusinessDays, isoDateOnly, parseDateOnly, todayDateOnly } = prazosModule

  const server: Server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const baseUrl = `http://127.0.0.1:${port}/api/v1`

  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const tenantIds: string[] = []
  const accountIds: string[] = []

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
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) }
  }

  try {
    await connectDB()

    const emailOf = (suffix: string) => `teste.entregas31.${suffix}.${stamp}@example.com`

    const makeAdmin = async (suffix: string) => {
      const user = await tb_users.create({
        id: randomUUID(),
        name: `Admin 31 ${suffix}`,
        email: emailOf(suffix),
        passwordHash: await bcrypt.hash(LOGIN_PASSWORD, 10),
        type: 'admin',
        status: 'active',
        emailVerified: true,
        twoFactorEnabled: true,
        plan: 'pro',
      })
      tenantIds.push(user.id)
      accountIds.push(user.id)
      return user
    }

    /** Login direto (sem código por e-mail): dispositivo autorizado recebe JWT; novo fica pendente. */
    const doLogin = (email: string, deviceId: string, deviceName = 'Máquina de teste') =>
      request('POST', '/auth/login', { email, password: LOGIN_PASSWORD, deviceId, deviceName })

    // ------------------------------------------------------------------
    console.log('1) Login direto (sem 2FA por e-mail) + dispositivos autorizados (admin bootstrap, usuário pendente/revogado)...')
    const admin = await makeAdmin('admin')
    const adminDevice = `dev-admin-${stamp}`
    const adminLogin = await doLogin(admin.email, adminDevice, 'Computador do escritório')
    assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.body))
    const adminToken = adminLogin.body.data.token as string
    assert.ok(adminToken)
    assert.equal(adminLogin.body.data.user.id, admin.id)
    const adminMe = await request('GET', '/users/me', undefined, adminToken)
    assert.equal(adminMe.status, 200, JSON.stringify(adminMe.body))
    assert.equal(adminMe.body.data.type, 'admin')

    // Token sem `did` (formato antigo) é recusado.
    const tokenSemDevice = jwt.sign({ sub: admin.id, type: 'admin' }, env.JWT_KEY, { expiresIn: '1h' })
    const semDid = await request('GET', '/users/me', undefined, tokenSemDevice)
    assert.equal(semDid.status, 401)
    assert.equal(semDid.body.code, 'SESSION_DEVICE_REQUIRED')

    // Login inválido e rota antiga de código removida.
    const badPass = await request('POST', '/auth/login', {
      email: admin.email,
      password: 'senha-errada',
      deviceId: adminDevice,
    })
    assert.equal(badPass.status, 401, JSON.stringify(badPass.body))
    const unknownEmail = await request('POST', '/auth/login', {
      email: `nao-existe.${stamp}@example.com`,
      password: LOGIN_PASSWORD,
      deviceId: adminDevice,
    })
    assert.equal(unknownEmail.status, 401, JSON.stringify(unknownEmail.body))
    const rotaAntiga = await request('POST', '/auth/login/2fa', {
      email: admin.email,
      code: '123456',
      deviceId: adminDevice,
    })
    assert.equal(rotaAntiga.status, 404, 'a etapa de código por e-mail deve ter sido removida')
    const adminDb = await tb_users.findOne({ id: admin.id }).select({ twoFactorCodeHash: 1 }).lean()
    assert.equal(adminDb?.twoFactorCodeHash ?? null, null, 'login não pode mais gerar código de verificação')

    // Admin cria o operador (tenant = admin) e o médico vinculado.
    const createdOperador = await request(
      'POST',
      '/users',
      {
        name: 'Operador 31',
        email: emailOf('operador'),
        password: LOGIN_PASSWORD,
        type: 'user',
        plan: 'free',
        status: 'active',
      },
      adminToken,
    )
    assert.equal(createdOperador.status, 201, JSON.stringify(createdOperador.body))
    const operador = createdOperador.body.data as { id: string; type: string }
    accountIds.push(operador.id)
    assert.equal(operador.type, 'user')
    const operadorDb = await tb_users.findOne({ id: operador.id }).lean()
    assert.equal(operadorDb?.ownerUserId, admin.id, 'funcionário criado pelo admin pertence ao tenant dele')

    // Operador tenta entrar em máquina nova: código válido, mas dispositivo pendente.
    const opDevice = `dev-op-${stamp}`
    const opPending = await doLogin(emailOf('operador'), opDevice, 'Máquina do operador')
    assert.equal(opPending.status, 403, JSON.stringify(opPending.body))
    assert.equal(opPending.body.code, 'DEVICE_PENDING')
    assert.equal(opPending.body.deviceId, opDevice)

    const devices1 = await request('GET', `/users/${operador.id}/devices`, undefined, adminToken)
    assert.equal(devices1.status, 200, JSON.stringify(devices1.body))
    const pendingDev = (devices1.body.data as Array<Record<string, any>>).find((d) => d.deviceId === opDevice)
    assert.equal(pendingDev?.status, 'pending')

    const authorize = await request('PATCH', `/users/${operador.id}/devices/${opDevice}`, { status: 'authorized' }, adminToken)
    assert.equal(authorize.status, 200, JSON.stringify(authorize.body))
    assert.equal(authorize.body.data.status, 'authorized')

    const opLogin = await doLogin(emailOf('operador'), opDevice, 'Máquina do operador')
    assert.equal(opLogin.status, 200, JSON.stringify(opLogin.body))
    const operadorToken = opLogin.body.data.token as string
    assert.equal(opLogin.body.data.user.type, 'user')
    assert.equal((await request('GET', '/users/me', undefined, operadorToken)).status, 200)

    // Revogar o dispositivo derruba a sessão existente e impede novo login.
    const revoke = await request('PATCH', `/users/${operador.id}/devices/${opDevice}`, { status: 'revoked' }, adminToken)
    assert.equal(revoke.status, 200, JSON.stringify(revoke.body))
    const afterRevoke = await request('GET', '/users/me', undefined, operadorToken)
    assert.equal(afterRevoke.status, 401)
    assert.equal(afterRevoke.body.code, 'DEVICE_REVOKED')
    const loginRevoked = await doLogin(emailOf('operador'), opDevice, 'Máquina do operador')
    assert.equal(loginRevoked.status, 403, JSON.stringify(loginRevoked.body))
    assert.equal(loginRevoked.body.code, 'DEVICE_REVOKED')

    // Reautorizar volta a permitir o login.
    await request('PATCH', `/users/${operador.id}/devices/${opDevice}`, { status: 'authorized' }, adminToken)
    const opLogin2 = await doLogin(emailOf('operador'), opDevice, 'Máquina do operador')
    assert.equal(opLogin2.status, 200, JSON.stringify(opLogin2.body))
    const operadorToken2 = opLogin2.body.data.token as string
    assert.equal((await request('GET', '/users/me', undefined, operadorToken2)).status, 200)

    // Conta desativada não entra.
    const inativo = await request(
      'POST',
      '/users',
      {
        name: 'Inativo 31',
        email: emailOf('inativo'),
        password: LOGIN_PASSWORD,
        type: 'assistent',
        plan: 'free',
        status: 'inactive',
      },
      adminToken,
    )
    assert.equal(inativo.status, 201, JSON.stringify(inativo.body))
    accountIds.push(inativo.body.data.id)
    const loginInativo = await request('POST', '/auth/login', {
      email: emailOf('inativo'),
      password: LOGIN_PASSWORD,
      deviceId: `dev-inativo-${stamp}`,
    })
    assert.equal(loginInativo.status, 403, JSON.stringify(loginInativo.body))
    assert.equal(loginInativo.body.code, 'ACCOUNT_INACTIVE')

    // Admin do escritório não pode excluir o computador onde está logado.
    const selfRevoke = await request('PATCH', `/users/${admin.id}/devices/${adminDevice}`, { status: 'revoked' }, adminToken)
    assert.equal(selfRevoke.status, 400, JSON.stringify(selfRevoke.body))
    console.log('   OK: login direto sem código por e-mail; dispositivo pendente/autorizado/revogado e admin bootstrap.')

    // ------------------------------------------------------------------
    console.log('2) Usuários: tipo médico, vínculo 1:1 e isolamento por tenant...')
    const medicoA = await request(
      'POST',
      '/medicos',
      { nome: 'Dr. Escopo A 31', crm: '31001', uf: 'BA', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(medicoA.status, 201, JSON.stringify(medicoA.body))
    const medicoAId = medicoA.body.data.id as string
    const medicoB = await request(
      'POST',
      '/medicos',
      { nome: 'Dr. Escopo B 31', crm: '31002', uf: 'BA', especialidade: 'Cardiologia' },
      adminToken,
    )
    assert.equal(medicoB.status, 201, JSON.stringify(medicoB.body))
    const medicoBId = medicoB.body.data.id as string

    const medicoUserEmail = emailOf('medico')
    const createdMedicoUser = await request(
      'POST',
      '/users',
      {
        name: 'Dr. Usuário A 31',
        email: medicoUserEmail,
        password: LOGIN_PASSWORD,
        type: 'medico',
        plan: 'free',
        status: 'active',
        medicoId: medicoAId,
      },
      adminToken,
    )
    assert.equal(createdMedicoUser.status, 201, JSON.stringify(createdMedicoUser.body))
    const medicoUser = createdMedicoUser.body.data as { id: string; type: string; medicoId: string }
    accountIds.push(medicoUser.id)
    assert.equal(medicoUser.type, 'medico')
    assert.equal(medicoUser.medicoId, medicoAId)

    // Vínculo 1:1: o mesmo médico não pode ser vinculado a dois usuários.
    const duplicateLink = await request(
      'POST',
      '/users',
      {
        name: 'Outro do mesmo médico',
        email: emailOf('medico2'),
        password: LOGIN_PASSWORD,
        type: 'medico',
        plan: 'free',
        status: 'active',
        medicoId: medicoAId,
      },
      adminToken,
    )
    assert.equal(duplicateLink.status, 409, JSON.stringify(duplicateLink.body))

    // Segundo administrador (outro tenant) não enxerga os dados do primeiro.
    const admin2 = await makeAdmin('admin2')
    const admin2Device = `dev-admin2-${stamp}`
    const admin2Login = await doLogin(admin2.email, admin2Device, 'Outro escritório')
    assert.equal(admin2Login.status, 200, JSON.stringify(admin2Login.body))
    const admin2RealToken = admin2Login.body.data.token as string

    const usersAdmin2 = await request('GET', '/users', undefined, admin2RealToken)
    assert.equal(usersAdmin2.status, 200)
    assert.ok(
      !(usersAdmin2.body.data as Array<Record<string, any>>).some((u) => u.id === operador.id || u.id === medicoUser.id),
      'admin de outro tenant não lista funcionários alheios',
    )
    const editOtherTenant = await request('PUT', `/users/${operador.id}`, { name: 'Invadido' }, admin2RealToken)
    assert.equal(editOtherTenant.status, 404)
    const devicesOtherTenant = await request('GET', `/users/${operador.id}/devices`, undefined, admin2RealToken)
    assert.equal(devicesOtherTenant.status, 404)
    const medicosAdmin2 = await request('GET', '/medicos', undefined, admin2RealToken)
    assert.equal(medicosAdmin2.status, 200)
    assert.ok(!(medicosAdmin2.body.data as Array<Record<string, any>>).some((m) => m.id === medicoAId))
    console.log('   OK: tipo médico com vínculo 1:1, tenant isolando usuários/médicos/dispositivos.')

    // ------------------------------------------------------------------
    console.log('3) CRM duplicado: normalização, 409 amigável e correção do existente...')
    // Caso real da cliente: o CRM 14006/BA já estava cadastrado no Dr. Francisco (com erro).
    const francisco = await request(
      'POST',
      '/medicos',
      { nome: 'Dr. Francisco Teste 31', crm: '14006', uf: 'BA', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(francisco.status, 201, JSON.stringify(francisco.body))
    const franciscoId = francisco.body.data.id as string

    const duplicado1 = await request(
      'POST',
      '/medicos',
      { nome: 'CAIO GUEDES MOREIRA DA SILVA', crm: ' CRM 14006 ', uf: 'ba', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(duplicado1.status, 409, JSON.stringify(duplicado1.body))
    assert.equal(duplicado1.body.code, 'CRM_DUPLICADO')
    assert.match(String(duplicado1.body.message), /14006\/BA/)
    assert.match(String(duplicado1.body.message), /Dr\. Francisco Teste 31/)
    assert.match(String(duplicado1.body.message), /corrija/i)

    const duplicado2 = await request(
      'POST',
      '/medicos',
      { nome: 'Caio', crm: '14.006', uf: 'BA', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(duplicado2.status, 409, JSON.stringify(duplicado2.body))
    assert.equal(duplicado2.body.code, 'CRM_DUPLICADO')

    const medicoC = await request(
      'POST',
      '/medicos',
      { nome: 'Dr. Caio 31', crm: '14.007', uf: 'ba', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(medicoC.status, 201, JSON.stringify(medicoC.body))
    assert.equal(medicoC.body.data.crm, '14007')
    assert.equal(medicoC.body.data.uf, 'BA')
    const medicoCId = medicoC.body.data.id as string

    const updateDuplicado = await request('PUT', `/medicos/${medicoCId}`, { crm: 'CRM: 14006' }, adminToken)
    assert.equal(updateDuplicado.status, 409, JSON.stringify(updateDuplicado.body))
    assert.equal(updateDuplicado.body.code, 'CRM_DUPLICADO')

    // Admin corrige o CRM do médico existente (Dr. Francisco) e o CRM antigo fica livre.
    const corrige = await request('PUT', `/medicos/${franciscoId}`, { crm: 'CRM 14009-B' }, adminToken)
    assert.equal(corrige.status, 200, JSON.stringify(corrige.body))
    assert.equal(corrige.body.data.crm, '14009B')
    const criaCaio = await request(
      'POST',
      '/medicos',
      { nome: 'CAIO GUEDES MOREIRA DA SILVA', crm: '14006', uf: 'BA', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(criaCaio.status, 201, JSON.stringify(criaCaio.body))
    assert.equal(criaCaio.body.data.crm, '14006')
    console.log('   OK: CRM normalizado, duplicidade bloqueada com 409 citando o existente e correção liberada.')

    // ------------------------------------------------------------------
    console.log('4) Obrigatórios reduzidos no envio da solicitação...')
    const pacienteMin = await request(
      'POST',
      '/pacientes',
      {
        nome: 'Paciente Mínimo 31',
        sexo: 'feminino',
        dataNascimento: '1990-05-10',
        convenio: 'PLANSERV',
        celular: '(71) 99999-0001',
        medicoId: medicoAId,
      },
      adminToken,
    )
    assert.equal(pacienteMin.status, 201, JSON.stringify(pacienteMin.body))
    const pacienteMinId = pacienteMin.body.data.id as string

    const semHospital = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteMinId, validarCompleto: true, rascunho: false },
      adminToken,
    )
    assert.equal(semHospital.status, 400, JSON.stringify(semHospital.body))
    assert.match(String(semHospital.body.message), /hospital/i)

    const pacienteSemConvenio = await request(
      'POST',
      '/pacientes',
      { nome: 'Paciente Sem Convênio 31', sexo: 'masculino', dataNascimento: '1985-01-01', celular: '71999990002' },
      adminToken,
    )
    assert.equal(pacienteSemConvenio.status, 201, JSON.stringify(pacienteSemConvenio.body))
    const semConvenio = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteSemConvenio.body.data.id, hospital: 'Hospital X', validarCompleto: true, rascunho: false },
      adminToken,
    )
    assert.equal(semConvenio.status, 400, JSON.stringify(semConvenio.body))
    assert.match(String(semConvenio.body.message), /convênio/i)

    const pacienteSemTelefone = await request(
      'POST',
      '/pacientes',
      { nome: 'Paciente Sem Fone 31', sexo: 'masculino', dataNascimento: '1985-01-01', convenio: 'PLANSERV' },
      adminToken,
    )
    assert.equal(pacienteSemTelefone.status, 201, JSON.stringify(pacienteSemTelefone.body))
    const semTelefone = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteSemTelefone.body.data.id, hospital: 'Hospital X', validarCompleto: true, rascunho: false },
      adminToken,
    )
    assert.equal(semTelefone.status, 400, JSON.stringify(semTelefone.body))
    assert.match(String(semTelefone.body.message), /celular|telefone/i)

    // Apenas os 6 essenciais (hospital + paciente): sem médico, procedimento, agenda etc.
    const cirurgiaMin = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteMinId,
        hospital: 'Hospital Mater Dei',
        validarCompleto: true,
        rascunho: false,
      },
      adminToken,
    )
    assert.equal(cirurgiaMin.status, 201, JSON.stringify(cirurgiaMin.body))
    assert.equal(cirurgiaMin.body.data.medicoId, '', 'médico deixou de ser obrigatório')
    assert.equal(cirurgiaMin.body.data.procedimento, '')
    assert.ok(cirurgiaMin.body.data.dataEntrada, 'data de envio automática ao sair de rascunho')
    assert.ok(cirurgiaMin.body.data.vencimentoHospital)
    assert.ok(cirurgiaMin.body.data.vencimentoConvenio)
    console.log('   OK: envio exige só hospital + dados essenciais do paciente; demais campos opcionais.')

    // Filtro por data de cadastro + ordenação (médicos e pacientes).
    const hojeIso = new Date().toISOString().slice(0, 10)
    const medHoje = await request('GET', `/medicos${qs({ dataInicio: hojeIso, dataFim: hojeIso })}`, undefined, adminToken)
    assert.equal(medHoje.status, 200, JSON.stringify(medHoje.body))
    assert.ok((medHoje.body.data as Array<Record<string, any>>).some((m) => m.id === medicoAId))
    const medAntigo = await request('GET', `/medicos${qs({ dataFim: '2000-01-01' })}`, undefined, adminToken)
    assert.equal(medAntigo.status, 200)
    assert.equal((medAntigo.body.data as Array<Record<string, any>>).length, 0)
    const medRecentes = await request('GET', `/medicos${qs({ sort: 'recentes' })}`, undefined, adminToken)
    assert.equal(medRecentes.status, 200)
    const pacHoje = await request('GET', `/pacientes${qs({ dataInicio: hojeIso, dataFim: hojeIso })}`, undefined, adminToken)
    assert.equal(pacHoje.status, 200, JSON.stringify(pacHoje.body))
    assert.ok((pacHoje.body.data as Array<Record<string, any>>).some((p) => p.id === pacienteMinId))
    const pacAntigo = await request('GET', `/pacientes${qs({ dataFim: '2000-01-01' })}`, undefined, adminToken)
    assert.equal(pacAntigo.status, 200)
    assert.equal((pacAntigo.body.data as Array<Record<string, any>>).length, 0)
    const pacRecentes = await request('GET', `/pacientes${qs({ sort: 'recentes' })}`, undefined, adminToken)
    assert.equal(pacRecentes.status, 200)
    assert.ok((pacRecentes.body.data as Array<Record<string, any>>).length > 0)
    console.log('   OK: médicos e pacientes aceitam filtro por data de cadastro e ordenação (além de A–Z).')

    // Anexo sem médico (solicitação com médico opcional) precisa passar da validação.
    const uploadSemMedico = await request(
      'POST',
      '/arquivos',
      {
        base64: Buffer.from('%PDF-1.4 teste sem medico').toString('base64'),
        nomeOriginal: 'teste-sem-medico.pdf',
        tipo: 'EXAME',
        pacienteId: pacienteMinId,
        cirurgiaId: cirurgiaMin.body.data.id,
      },
      adminToken,
    )
    assert.equal(
      uploadSemMedico.status,
      201,
      `upload de PDF sem médico deveria funcionar: ${uploadSemMedico.status} ${JSON.stringify(uploadSemMedico.body)}`,
    )
    const anexoId = uploadSemMedico.body.data.id as string
    assert.ok(!uploadSemMedico.body.data.medicoId, 'anexo sem médico fica com médico vazio')
    // Nome no storage é alfanumérico aleatório (16 chars + extensão); nome original só nos metadados.
    const basePath = String(uploadSemMedico.body.data.path).split('/').pop() ?? ''
    assert.match(basePath, /^[A-Za-z0-9]{16}\.pdf$/, `nome do objeto deveria ser aleatório: ${basePath}`)
    assert.ok(!String(uploadSemMedico.body.data.path).includes('teste-sem-medico'))
    assert.ok(!String(uploadSemMedico.body.data.cdnUrl).includes('teste-sem-medico'))
    assert.equal(uploadSemMedico.body.data.nomeOriginal, 'teste-sem-medico.pdf')
    // Mesmo nome original enviado de novo gera outro id/caminho (sem duplicidade/colisão).
    const uploadMesmoNome = await request(
      'POST',
      '/arquivos',
      {
        base64: Buffer.from('%PDF-1.4 segundo arquivo').toString('base64'),
        nomeOriginal: 'teste-sem-medico.pdf',
        tipo: 'EXAME',
        pacienteId: pacienteMinId,
        cirurgiaId: cirurgiaMin.body.data.id,
      },
      adminToken,
    )
    assert.equal(uploadMesmoNome.status, 201, JSON.stringify(uploadMesmoNome.body))
    assert.notEqual(uploadMesmoNome.body.data.id, anexoId)
    assert.notEqual(uploadMesmoNome.body.data.path, uploadSemMedico.body.data.path)
    const segundoId = uploadMesmoNome.body.data.id as string
    assert.equal((await request('DELETE', `/arquivos/${segundoId}`, undefined, adminToken)).status, 200)
    // Exibição/listagem: aparece na cirurgia e no tenant; não aparece para outro tenant.
    const listaAnexo = await request('GET', `/arquivos${qs({ cirurgiaId: cirurgiaMin.body.data.id })}`, undefined, adminToken)
    assert.equal(listaAnexo.status, 200, JSON.stringify(listaAnexo.body))
    assert.ok((listaAnexo.body.data as Array<Record<string, any>>).some((a) => a.id === anexoId))
    const listaAnexoOp = await request('GET', `/arquivos${qs({ cirurgiaId: cirurgiaMin.body.data.id })}`, undefined, operadorToken2)
    assert.equal(listaAnexoOp.status, 200)
    assert.ok((listaAnexoOp.body.data as Array<Record<string, any>>).some((a) => a.id === anexoId), 'operador do tenant vê o anexo')
    const listaAnexoOutro = await request('GET', `/arquivos${qs({ cirurgiaId: cirurgiaMin.body.data.id })}`, undefined, admin2RealToken)
    assert.equal(listaAnexoOutro.status, 200)
    assert.equal((listaAnexoOutro.body.data as unknown[]).length, 0, 'outro tenant não vê o anexo')

    // Download inline (Abrir) e attachment (baixar) — admin e operador do tenant; outro tenant 404.
    const downloadSemMedico = await fetch(`${baseUrl}/arquivos/${anexoId}/download?inline=1`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(downloadSemMedico.status, 200)
    assert.match(String(downloadSemMedico.headers.get('content-disposition') ?? ''), /^inline;/)
    const bytes = Buffer.from(await downloadSemMedico.arrayBuffer())
    assert.equal(bytes.toString('utf8'), '%PDF-1.4 teste sem medico', 'conteúdo baixado deve ser o PDF enviado')
    const downloadAttach = await fetch(`${baseUrl}/arquivos/${anexoId}/download`, {
      headers: { Authorization: `Bearer ${operadorToken2}` },
    })
    assert.equal(downloadAttach.status, 200)
    assert.match(String(downloadAttach.headers.get('content-disposition') ?? ''), /^attachment;/)
    assert.equal(Buffer.from(await downloadAttach.arrayBuffer()).toString('utf8'), '%PDF-1.4 teste sem medico')
    assert.equal((await request('GET', `/arquivos/${anexoId}/download`, undefined, admin2RealToken)).status, 404)

    // Atualização de metadados e do conteúdo do anexo local (sem médico).
    const atualizaAnexo = await request(
      'PUT',
      `/arquivos/${anexoId}`,
      { observacoes: 'atualizado', base64: Buffer.from('%PDF-1.5 atualizado').toString('base64'), contentType: 'application/pdf' },
      adminToken,
    )
    assert.equal(atualizaAnexo.status, 200, JSON.stringify(atualizaAnexo.body))
    assert.equal(atualizaAnexo.body.data.observacoes, 'atualizado')
    assert.equal(atualizaAnexo.body.data.medicoId, '')
    const downloadAtualizado = await fetch(`${baseUrl}/arquivos/${anexoId}/download?inline=1`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(downloadAtualizado.status, 200)
    assert.equal(Buffer.from(await downloadAtualizado.arrayBuffer()).toString('utf8'), '%PDF-1.5 atualizado')

    // Exclusão: operador e outro tenant não podem; admin do tenant exclui e o arquivo some (registro + conteúdo).
    assert.equal((await request('DELETE', `/arquivos/${anexoId}`, undefined, operadorToken2)).status, 403)
    assert.equal((await request('DELETE', `/arquivos/${anexoId}`, undefined, admin2RealToken)).status, 404)
    const delAnexo = await request('DELETE', `/arquivos/${anexoId}`, undefined, adminToken)
    assert.equal(delAnexo.status, 200, JSON.stringify(delAnexo.body))
    assert.equal((await request('GET', `/arquivos/${anexoId}`, undefined, adminToken)).status, 404)
    assert.equal((await request('GET', `/arquivos/${anexoId}/download`, undefined, adminToken)).status, 404)
    assert.equal(await tb_arquivos_conteudo.findOne({ arquivoId: anexoId }).lean(), null, 'conteúdo local deve ser apagado junto')
    const listaDepoisDel = await request('GET', `/arquivos${qs({ cirurgiaId: cirurgiaMin.body.data.id })}`, undefined, adminToken)
    assert.equal(listaDepoisDel.status, 200)
    assert.equal((listaDepoisDel.body.data as unknown[]).length, 0)
    const uploadSemPaciente = await request(
      'POST',
      '/arquivos',
      {
        base64: Buffer.from('%PDF-1.4 teste').toString('base64'),
        nomeOriginal: 'teste-sem-paciente.pdf',
        tipo: 'EXAME',
      },
      adminToken,
    )
    assert.equal(uploadSemPaciente.status, 400, JSON.stringify(uploadSemPaciente.body))
    console.log('   OK: anexo PDF sem médico: upload, exibição/listagem, download inline/attachment, atualização, isolamento e exclusão verificados.')

    // ------------------------------------------------------------------
    console.log('5) Datas em dias úteis, vencimentos editáveis, atrasos, liminar/parcial e filtros...')
    const cirurgiaPrazos = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteMinId,
        medicoId: medicoAId,
        procedimento: 'Cirurgia Prazos 31',
        hospital: 'Hospital Mater Dei',
        rascunho: true,
      },
      adminToken,
    )
    assert.equal(cirurgiaPrazos.status, 201, JSON.stringify(cirurgiaPrazos.body))
    const prazosId = cirurgiaPrazos.body.data.id as string
    assert.equal(cirurgiaPrazos.body.data.dataEntrada, null, 'rascunho ainda não tem data de envio')

    // Quinta 31/12/2026: +7 dias úteis = 11/01/2027; +21 = 29/01/2027.
    const enviada = await request(
      'PUT',
      `/cirurgias/${prazosId}`,
      { rascunho: false, validarCompleto: true, dataEntrada: '2026-12-31' },
      adminToken,
    )
    assert.equal(enviada.status, 200, JSON.stringify(enviada.body))
    assert.equal(enviada.body.data.dataEntrada, '2026-12-31')
    assert.equal(enviada.body.data.vencimentoHospital, '2027-01-11')
    assert.equal(enviada.body.data.vencimentoConvenio, '2027-01-29')
    assert.equal(enviada.body.data.atrasoHospital, false)
    assert.equal(enviada.body.data.atrasoConvenio, false)

    // Alterar a data de envio recalcula os vencimentos (segunda 04/01/2027).
    const novaEntrada = await request('PUT', `/cirurgias/${prazosId}`, { dataEntrada: '2027-01-04' }, adminToken)
    assert.equal(novaEntrada.status, 200, JSON.stringify(novaEntrada.body))
    assert.equal(novaEntrada.body.data.vencimentoHospital, '2027-01-13')
    assert.equal(novaEntrada.body.data.vencimentoConvenio, '2027-02-02')

    // Vencimento manual é respeitado.
    const manual = await request('PUT', `/cirurgias/${prazosId}`, { vencimentoHospital: '2027-01-20' }, adminToken)
    assert.equal(manual.status, 200, JSON.stringify(manual.body))
    assert.equal(manual.body.data.vencimentoHospital, '2027-01-20')
    const mantem = await request('PUT', `/cirurgias/${prazosId}`, { observacoes: 'sem mudar datas' }, adminToken)
    assert.equal(mantem.status, 200, JSON.stringify(mantem.body))
    assert.equal(mantem.body.data.vencimentoHospital, '2027-01-20')

    // Vencimento anterior à data de envio é rejeitado.
    const invalido = await request(
      'PUT',
      `/cirurgias/${prazosId}`,
      { dataEntrada: '2027-01-25', vencimentoHospital: '2027-01-20' },
      adminToken,
    )
    assert.equal(invalido.status, 400, JSON.stringify(invalido.body))
    assert.match(String(invalido.body.message), /anterior à data de envio/i)

    // Volta data de envio para a data atual para o cálculo de atraso abaixo.
    const hoje = todayDateOnly()
    const diasAtras = (dias: number) => isoDateOnly(new Date(hoje.getTime() - dias * 86_400_000)) as string
    // 40 dias corridos atrás: venc. hospital (+7 úteis) e convênio (+21 úteis) já passaram.
    const entradaAtrasada = diasAtras(40)
    const dataAtrasada = parseDateOnly(entradaAtrasada) as Date
    // 25 dias corridos atrás: hospital vencido (+7 úteis ≈ 33 dias atrás), convênio no futuro.
    const entradaHospital = diasAtras(25)

    const atrasoAmbos = await request(
      'PUT',
      `/cirurgias/${prazosId}`,
      {
        dataEntrada: entradaAtrasada,
        vencimentoHospital: undefined,
        vencimentoConvenio: undefined,
        liminar: true,
        parcial: true,
      },
      adminToken,
    )
    // JSON.stringify remove undefined: manda null para limpar os vencimentos manuais.
    const atrasoLimpo = atrasoAmbos.status === 200
      ? atrasoAmbos
      : await request(
          'PUT',
          `/cirurgias/${prazosId}`,
          { dataEntrada: entradaAtrasada, vencimentoHospital: null, vencimentoConvenio: null, liminar: true, parcial: true },
          adminToken,
        )
    assert.equal(atrasoLimpo.status, 200, JSON.stringify(atrasoLimpo.body))
    assert.equal(atrasoLimpo.body.data.vencimentoHospital, isoDateOnly(addBusinessDays(dataAtrasada, 7)))
    assert.equal(atrasoLimpo.body.data.vencimentoConvenio, isoDateOnly(addBusinessDays(dataAtrasada, 21)))
    assert.equal(atrasoLimpo.body.data.atrasoHospital, true)
    assert.equal(atrasoLimpo.body.data.atrasoConvenio, true)
    assert.ok(atrasoLimpo.body.data.diasAtrasoHospital > 0)
    assert.ok(atrasoLimpo.body.data.diasAtrasoConvenio > 0)
    assert.equal(atrasoLimpo.body.data.liminar, true)
    assert.equal(atrasoLimpo.body.data.parcial, true)

    // Só hospital atrasado.
    const cirurgiaHospital = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteMinId,
        medicoId: medicoBId,
        procedimento: 'Cirurgia Hospital 31',
        hospital: 'Hospital Cardiopulmonar',
        rascunho: false,
        dataEntrada: entradaHospital,
      },
      adminToken,
    )
    assert.equal(cirurgiaHospital.status, 201, JSON.stringify(cirurgiaHospital.body))
    const hospitalId = cirurgiaHospital.body.data.id as string
    assert.equal(cirurgiaHospital.body.data.atrasoHospital, true)
    assert.equal(cirurgiaHospital.body.data.atrasoConvenio, false)

    // Finalizada não conta atraso: autorizada tira hospital, mas não convênio; realizada tira ambos.
    const finalizada = await request('PUT', `/cirurgias/${prazosId}`, { solicitacao: 'autorizada' }, adminToken)
    assert.equal(finalizada.status, 200, JSON.stringify(finalizada.body))
    assert.equal(finalizada.body.data.atrasoHospital, false)
    assert.equal(finalizada.body.data.atrasoConvenio, true)
    const realizada = await request('PUT', `/cirurgias/${prazosId}`, { solicitacao: 'realizada' }, adminToken)
    assert.equal(realizada.status, 200, JSON.stringify(realizada.body))
    assert.equal(realizada.body.data.atrasoHospital, false)
    assert.equal(realizada.body.data.atrasoConvenio, false)

    // Volta para pendente para os filtros/indicadores.
    await request('PUT', `/cirurgias/${prazosId}`, { solicitacao: 'pendente' }, adminToken)

    const filtroAtrasoHosp = await request('GET', '/cirurgias?atrasoHospital=1', undefined, adminToken)
    assert.equal(filtroAtrasoHosp.status, 200, JSON.stringify(filtroAtrasoHosp.body))
    const idsAtrasoHosp = (filtroAtrasoHosp.body.data as Array<Record<string, any>>).map((c) => c.id)
    assert.ok(idsAtrasoHosp.includes(prazosId) && idsAtrasoHosp.includes(hospitalId))
    assert.ok(!idsAtrasoHosp.includes(cirurgiaMin.body.data.id))
    assert.ok((filtroAtrasoHosp.body.data as Array<Record<string, any>>).every((c) => c.atrasoHospital === true))

    const filtroAtrasoConv = await request('GET', '/cirurgias?atrasoConvenio=1', undefined, adminToken)
    assert.equal(filtroAtrasoConv.status, 200)
    const idsAtrasoConv = (filtroAtrasoConv.body.data as Array<Record<string, any>>).map((c) => c.id)
    assert.ok(idsAtrasoConv.includes(prazosId))
    assert.ok(!idsAtrasoConv.includes(hospitalId))
    assert.ok((filtroAtrasoConv.body.data as Array<Record<string, any>>).every((c) => c.atrasoConvenio === true))

    const filtroLiminar = await request('GET', '/cirurgias?liminar=1', undefined, adminToken)
    assert.equal(filtroLiminar.status, 200)
    assert.ok((filtroLiminar.body.data as Array<Record<string, any>>).every((c) => c.liminar === true))
    assert.ok((filtroLiminar.body.data as Array<Record<string, any>>).some((c) => c.id === prazosId))

    const filtroParcial = await request('GET', '/cirurgias?parcial=1', undefined, adminToken)
    assert.equal(filtroParcial.status, 200)
    assert.ok((filtroParcial.body.data as Array<Record<string, any>>).every((c) => c.parcial === true))
    assert.ok((filtroParcial.body.data as Array<Record<string, any>>).some((c) => c.id === prazosId))

    const solicitacoes = await request('GET', '/cirurgias/solicitacoes?atrasoHospital=1&liminar=1', undefined, adminToken)
    assert.equal(solicitacoes.status, 200, JSON.stringify(solicitacoes.body))
    const solItems = solicitacoes.body.data as Array<Record<string, any>>
    assert.ok(solItems.length > 0)
    assert.ok(solItems.every((i) => i.atrasoHospital === true && i.liminar === true))
    const solPrazos = solItems.find((i) => i.id === prazosId)
    assert.ok(solPrazos)
    assert.equal(solPrazos?.vencimentoHospital, isoDateOnly(addBusinessDays(dataAtrasada, 7)))
    assert.equal(solPrazos?.dataEntrada, entradaAtrasada)

    const resumo = await request('GET', '/cirurgias/solicitacoes/resumo', undefined, adminToken)
    assert.equal(resumo.status, 200, JSON.stringify(resumo.body))
    const rd = resumo.body.data
    assert.ok(rd.atrasoHospital >= 2, JSON.stringify(rd))
    assert.ok(rd.atrasoConvenio >= 1, JSON.stringify(rd))
    assert.ok(rd.liminar >= 1)
    assert.ok(rd.parcial >= 1)
    console.log('   OK: +7/+21 dias úteis, recálculo/manual, atrasos, liminar/parcial, filtros e resumo.')

    // ------------------------------------------------------------------
    console.log('6) Escopo do médico: próprios processos, sem acesso cruzado, mutações restritas...')
    const pacienteA = await request(
      'POST',
      '/pacientes',
      {
        nome: 'Paciente do Médico A 31',
        sexo: 'feminino',
        dataNascimento: '1970-02-02',
        convenio: 'BRADESCO SAÚDE',
        celular: '71999990010',
        medicoId: medicoAId,
      },
      adminToken,
    )
    assert.equal(pacienteA.status, 201, JSON.stringify(pacienteA.body))
    const pacienteAId = pacienteA.body.data.id as string
    const pacienteB = await request(
      'POST',
      '/pacientes',
      {
        nome: 'Paciente do Médico B 31',
        sexo: 'masculino',
        dataNascimento: '1972-03-03',
        convenio: 'BRADESCO SAÚDE',
        celular: '71999990011',
        medicoId: medicoBId,
      },
      adminToken,
    )
    assert.equal(pacienteB.status, 201, JSON.stringify(pacienteB.body))
    const pacienteBId = pacienteB.body.data.id as string

    const cirurgiaA = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteAId,
        medicoId: medicoAId,
        procedimento: 'Cirurgia do Médico A 31',
        hospital: 'Hospital A',
        rascunho: false,
      },
      adminToken,
    )
    assert.equal(cirurgiaA.status, 201, JSON.stringify(cirurgiaA.body))
    const cirurgiaAId = cirurgiaA.body.data.id as string
    const cirurgiaB = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteBId,
        medicoId: medicoBId,
        procedimento: 'Cirurgia do Médico B 31',
        hospital: 'Hospital B',
        rascunho: false,
      },
      adminToken,
    )
    assert.equal(cirurgiaB.status, 201, JSON.stringify(cirurgiaB.body))
    const cirurgiaBId = cirurgiaB.body.data.id as string

    // Login real do usuário médico: máquina pendente até o admin autorizar.
    const medicoDevice = `dev-medico-${stamp}`
    const medPending = await doLogin(medicoUserEmail, medicoDevice, 'Consultório do médico')
    assert.equal(medPending.status, 403, JSON.stringify(medPending.body))
    assert.equal(medPending.body.code, 'DEVICE_PENDING')
    await request('PATCH', `/users/${medicoUser.id}/devices/${medicoDevice}`, { status: 'authorized' }, adminToken)
    const medLogin = await doLogin(medicoUserEmail, medicoDevice, 'Consultório do médico')
    assert.equal(medLogin.status, 200, JSON.stringify(medLogin.body))
    const medicoToken = medLogin.body.data.token as string
    assert.equal(medLogin.body.data.user.type, 'medico')
    assert.equal(medLogin.body.data.user.medicoId, medicoAId)

    // Lista de cirurgias: só as do médico A.
    const cirMed = await request('GET', '/cirurgias', undefined, medicoToken)
    assert.equal(cirMed.status, 200, JSON.stringify(cirMed.body))
    const cirMedList = cirMed.body.data as Array<Record<string, any>>
    assert.ok(cirMedList.length > 0)
    assert.ok(cirMedList.every((c) => c.medicoId === medicoAId), 'médico só lista as próprias cirurgias')
    assert.ok(cirMedList.some((c) => c.id === cirurgiaAId))
    assert.ok(!cirMedList.some((c) => c.id === cirurgiaBId))
    // Query string ?medicoId= não pode furar o escopo obrigatório do médico.
    const cirMedBypass = await request('GET', `/cirurgias${qs({ medicoId: medicoBId })}`, undefined, medicoToken)
    assert.equal(cirMedBypass.status, 200)
    assert.ok((cirMedBypass.body.data as Array<Record<string, any>>).every((c) => c.medicoId === medicoAId))
    assert.ok(!(cirMedBypass.body.data as Array<Record<string, any>>).some((c) => c.id === cirurgiaBId))
    const solMedBypass = await request('GET', `/cirurgias/solicitacoes${qs({ medicoId: medicoBId })}`, undefined, medicoToken)
    assert.equal(solMedBypass.status, 200)
    assert.ok(!(solMedBypass.body.data as Array<Record<string, any>>).some((i) => i.medicoId === medicoBId))

    // Sem acesso cruzado por ID.
    assert.equal((await request('GET', `/cirurgias/${cirurgiaBId}`, undefined, medicoToken)).status, 404)
    assert.equal((await request('PUT', `/cirurgias/${cirurgiaBId}`, { hospital: 'Hack' }, medicoToken)).status, 404)
    assert.equal((await request('PATCH', `/cirurgias/${cirurgiaBId}/solicitacao`, { solicitacao: 'em_analise' }, medicoToken)).status, 403)
    assert.equal((await request('DELETE', `/cirurgias/${cirurgiaAId}`, undefined, medicoToken)).status, 403)

    // Edição da própria cirurgia: médico não troca o médico responsável nem campos administrativos.
    const cirurgiaAAntes = await request('GET', `/cirurgias/${cirurgiaAId}`, undefined, adminToken)
    const antes = cirurgiaAAntes.body.data as Record<string, any>
    const editPropria = await request(
      'PUT',
      `/cirurgias/${cirurgiaAId}`,
      {
        hospital: 'Hospital A Atualizado',
        medicoId: medicoBId,
        liminar: !antes.liminar,
        parcial: !antes.parcial,
        dataEntrada: '2020-01-01',
        vencimentoHospital: '2020-01-02',
        vencimentoConvenio: '2020-01-03',
        solicitacao: 'faturada',
        status: 'cancelada',
        cobranca: 'paga',
        guia: 'GUIA-HACK',
        validadeAut: '2020-01-05',
        envio: 'email',
        tipo: 'urgencia',
      },
      medicoToken,
    )
    assert.equal(editPropria.status, 200, JSON.stringify(editPropria.body))
    assert.equal(editPropria.body.data.hospital, 'Hospital A Atualizado')
    assert.equal(editPropria.body.data.medicoId, medicoAId, 'médico não pode passar a cirurgia para outro')
    assert.equal(editPropria.body.data.liminar, antes.liminar, 'médico não altera liminar')
    assert.equal(editPropria.body.data.parcial, antes.parcial, 'médico não altera parcial')
    assert.equal(editPropria.body.data.dataEntrada, antes.dataEntrada, 'médico não altera data de envio')
    assert.equal(editPropria.body.data.vencimentoHospital, antes.vencimentoHospital, 'médico não altera vencimento hospital')
    assert.equal(editPropria.body.data.vencimentoConvenio, antes.vencimentoConvenio, 'médico não altera vencimento convênio')
    assert.equal(editPropria.body.data.solicitacao, antes.solicitacao, 'médico não altera status da solicitação')
    assert.equal(editPropria.body.data.status, antes.status, 'médico não altera status')
    assert.equal(editPropria.body.data.guia, antes.guia, 'médico não altera guia')
    assert.equal(editPropria.body.data.envio, antes.envio, 'médico não altera envio')

    // Criação pelo médico ignora campos administrativos enviados no body.
    const cirMedAdmin = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteAId,
        hospital: 'Hospital A',
        procedimento: 'Tentativa admin 31',
        liminar: true,
        parcial: true,
        solicitacao: 'faturada',
        guia: 'GUIA-HACK',
        validadeAut: '2020-01-05',
        envio: 'email',
        dataEntrada: '2020-01-01',
        vencimentoHospital: '2020-01-02',
        temOpme: true,
        tipo: 'urgencia',
      },
      medicoToken,
    )
    assert.equal(cirMedAdmin.status, 201, JSON.stringify(cirMedAdmin.body))
    assert.equal(cirMedAdmin.body.data.liminar, false, 'médico não cria com liminar')
    assert.equal(cirMedAdmin.body.data.parcial, false, 'médico não cria com parcial')
    assert.equal(cirMedAdmin.body.data.solicitacao, 'pendente')
    assert.equal(cirMedAdmin.body.data.guia, null)
    assert.equal(cirMedAdmin.body.data.envio, null)
    assert.equal(cirMedAdmin.body.data.temOpme, false)
    assert.notEqual(cirMedAdmin.body.data.dataEntrada, '2020-01-01', 'data de envio manual do médico é ignorada')
    assert.notEqual(cirMedAdmin.body.data.vencimentoHospital, '2020-01-02')

    // Escopo de arquivos do médico: vê anexo de cirurgia própria mesmo sem medicoId no arquivo;
    // não vê/baixa arquivo com medicoId dele mas vinculado a cirurgia de outro médico.
    const arqSemMedicoProprio = await request(
      'POST',
      '/arquivos',
      {
        base64: Buffer.from('%PDF-1.4 anexo da cirurgia A').toString('base64'),
        nomeOriginal: 'scope-proprio.pdf',
        tipo: 'EXAME',
        pacienteId: pacienteAId,
        cirurgiaId: cirurgiaAId,
      },
      adminToken,
    )
    assert.equal(arqSemMedicoProprio.status, 201, JSON.stringify(arqSemMedicoProprio.body))
    const arqIdProprio = arqSemMedicoProprio.body.data.id as string
    assert.equal(arqSemMedicoProprio.body.data.medicoId, '')
    const arqArmadilha = await request(
      'POST',
      '/arquivos',
      {
        base64: Buffer.from('%PDF-1.4 anexo de outra cirurgia').toString('base64'),
        nomeOriginal: 'scope-armadilha.pdf',
        tipo: 'EXAME',
        medicoId: medicoAId,
        pacienteId: pacienteBId,
        cirurgiaId: cirurgiaBId,
      },
      adminToken,
    )
    assert.equal(arqArmadilha.status, 201, JSON.stringify(arqArmadilha.body))
    const arqIdArmadilha = arqArmadilha.body.data.id as string
    const arqsMed = await request('GET', `/arquivos${qs({ cirurgiaId: cirurgiaAId })}`, undefined, medicoToken)
    assert.equal(arqsMed.status, 200, JSON.stringify(arqsMed.body))
    assert.ok((arqsMed.body.data as Array<Record<string, any>>).some((a) => a.id === arqIdProprio), 'médico vê anexo da própria cirurgia')
    assert.ok(!(arqsMed.body.data as Array<Record<string, any>>).some((a) => a.id === arqIdArmadilha))
    assert.equal((await request('GET', `/arquivos/${arqIdProprio}`, undefined, medicoToken)).status, 200)
    const dlProprio = await fetch(`${baseUrl}/arquivos/${arqIdProprio}/download?inline=1`, {
      headers: { Authorization: `Bearer ${medicoToken}` },
    })
    assert.equal(dlProprio.status, 200)
    assert.equal(Buffer.from(await dlProprio.arrayBuffer()).toString('utf8'), '%PDF-1.4 anexo da cirurgia A')
    assert.equal((await request('GET', `/arquivos/${arqIdArmadilha}`, undefined, medicoToken)).status, 404)
    assert.equal((await request('GET', `/arquivos/${arqIdArmadilha}/download`, undefined, medicoToken)).status, 404)

    // Criação: médico sempre vincula a si e só usa paciente do seu escopo.
    const cirMedNova = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteAId, hospital: 'Hospital A', medicoId: medicoBId, procedimento: 'Nova do médico' },
      medicoToken,
    )
    assert.equal(cirMedNova.status, 201, JSON.stringify(cirMedNova.body))
    assert.equal(cirMedNova.body.data.medicoId, medicoAId)

    const cirPacienteAlheio = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteBId, hospital: 'Hospital A' },
      medicoToken,
    )
    assert.equal(cirPacienteAlheio.status, 400, JSON.stringify(cirPacienteAlheio.body))

    const pacMed = await request(
      'POST',
      '/pacientes',
      {
        nome: 'Paciente Criado pelo Médico 31',
        sexo: 'masculino',
        dataNascimento: '1980-04-04',
        convenio: 'PLANSERV',
        celular: '71999990012',
        medicoId: medicoBId,
      },
      medicoToken,
    )
    assert.equal(pacMed.status, 201, JSON.stringify(pacMed.body))
    assert.equal(pacMed.body.data.medicoId, medicoAId)
    const pacMedList = await request('GET', '/pacientes', undefined, medicoToken)
    assert.equal(pacMedList.status, 200)
    const pacIdsMed = (pacMedList.body.data as Array<Record<string, any>>).map((p) => p.id)
    assert.ok(pacIdsMed.includes(pacienteAId))
    assert.ok(pacIdsMed.includes(pacMed.body.data.id))
    assert.ok(!pacIdsMed.includes(pacienteBId), 'médico não lista pacientes de outro médico')

    // Paciente compartilhado via cirurgia de outro médico não pode ser "tomado" pelo médico.
    const cirCompart = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteBId, medicoId: medicoAId, procedimento: 'Compartilhada 31', hospital: 'Hospital A', rascunho: false },
      adminToken,
    )
    assert.equal(cirCompart.status, 201, JSON.stringify(cirCompart.body))
    const tentaTomar = await request(
      'PUT',
      `/pacientes/${pacienteBId}`,
      { observacoes: 'compartilhado', medicoId: medicoAId },
      medicoToken,
    )
    assert.equal(tentaTomar.status, 200, JSON.stringify(tentaTomar.body))
    assert.equal(tentaTomar.body.data.medicoId, medicoBId, 'médico não pode reatribuir paciente de outro médico')
    const tentaLimpar = await request('PUT', `/pacientes/${pacienteBId}`, { medicoId: '' }, medicoToken)
    assert.equal(tentaLimpar.status, 200, JSON.stringify(tentaLimpar.body))
    assert.equal(tentaLimpar.body.data.medicoId, medicoBId, 'médico não pode desvincular o responsável do paciente')

    // Rotas administrativas/globais negadas.
    assert.equal((await request('GET', '/medicos', undefined, medicoToken)).status, 403)
    assert.equal((await request('POST', '/medicos', { nome: 'X', crm: '1', uf: 'BA', especialidade: 'X' }, medicoToken)).status, 403)
    assert.equal((await request('GET', '/users', undefined, medicoToken)).status, 403)
    assert.equal((await request('GET', '/relatorios', undefined, medicoToken)).status, 403)
    assert.equal((await request('POST', '/relatorios/gerar', { tipo: 'geral' }, medicoToken)).status, 403)
    assert.equal((await request('GET', '/financeiro', undefined, medicoToken)).status, 403)
    assert.equal((await request('GET', '/cirurgias/realizadas', undefined, medicoToken)).status, 403)
    assert.equal((await request('GET', '/cirurgias/realizadas/resumo', undefined, medicoToken)).status, 403)
    assert.equal((await request('PATCH', `/cirurgias/${cirurgiaAId}/cobranca`, { cobranca: 'paga' }, medicoToken)).status, 403)

    // Solicitações/resumo/sugestões dentro do escopo.
    const solMed = await request('GET', '/cirurgias/solicitacoes', undefined, medicoToken)
    assert.equal(solMed.status, 200, JSON.stringify(solMed.body))
    const solMedList = solMed.body.data as Array<Record<string, any>>
    assert.ok(solMedList.length > 0)
    assert.ok(solMedList.every((i) => i.medicoId === medicoAId))
    const sugMed = await request('GET', '/cirurgias/sugestoes', undefined, medicoToken)
    assert.equal(sugMed.status, 200)
    assert.ok(!(sugMed.body.data.hospitais as string[]).includes('Hospital B'))
    assert.ok((sugMed.body.data.hospitais as string[]).includes('Hospital A Atualizado') || (sugMed.body.data.hospitais as string[]).includes('Hospital A'))
    assert.ok((sugMed.body.data.medicos as Array<{ id: string }>).every((m) => m.id === medicoAId))
    const resumoMed = await request('GET', '/cirurgias/solicitacoes/resumo', undefined, medicoToken)
    assert.equal(resumoMed.status, 200)
    // O médico A tem exatamente 1 cirurgia atrasada (a de prazos criada com ele); as demais são do admin/outro médico.
    assert.equal(resumoMed.body.data.atrasoHospital, 1, 'resumo do médico só considera as próprias cirurgias')
    assert.equal(resumoMed.body.data.atrasoConvenio, 1)

    // Evoluções: só nas próprias; autor é o usuário logado.
    const evoB = await request('POST', `/cirurgias/${cirurgiaBId}/evolucoes`, { texto: 'Tentativa no caso alheio' }, medicoToken)
    assert.equal(evoB.status, 404)
    assert.equal((await request('GET', `/cirurgias/${cirurgiaBId}/evolucoes`, undefined, medicoToken)).status, 404)
    const evoA = await request('POST', `/cirurgias/${cirurgiaAId}/evolucoes`, { texto: 'Evolução do médico A' }, medicoToken)
    assert.equal(evoA.status, 201, JSON.stringify(evoA.body))
    assert.equal(evoA.body.data.autor, 'Dr. Usuário A 31')
    const evoList = await request('GET', `/cirurgias/${cirurgiaAId}/evolucoes`, undefined, medicoToken)
    assert.equal(evoList.status, 200)
    assert.ok((evoList.body.data as Array<Record<string, any>>).some((e) => e.texto === 'Evolução do médico A'))

    // Autorizações e OPME: leitura/escrita só das próprias cirurgias.
    const autA = await request('POST', '/autorizacoes', { cirurgiaId: cirurgiaAId, convenio: 'BRADESCO SAÚDE' }, adminToken)
    assert.equal(autA.status, 201, JSON.stringify(autA.body))
    const autB = await request('POST', '/autorizacoes', { cirurgiaId: cirurgiaBId, convenio: 'BRADESCO SAÚDE' }, adminToken)
    assert.equal(autB.status, 201, JSON.stringify(autB.body))
    const autListMed = await request('GET', '/autorizacoes', undefined, medicoToken)
    assert.equal(autListMed.status, 200, JSON.stringify(autListMed.body))
    const autIdsMed = (autListMed.body.data as Array<Record<string, any>>).map((a) => a.id)
    assert.ok(autIdsMed.includes(autA.body.data.id))
    assert.ok(!autIdsMed.includes(autB.body.data.id))
    const autCrossList = await request('GET', `/autorizacoes${qs({ cirurgiaId: cirurgiaBId })}`, undefined, medicoToken)
    assert.equal(autCrossList.status, 200)
    assert.equal((autCrossList.body.data as unknown[]).length, 0)
    assert.equal((await request('PATCH', `/autorizacoes/${autB.body.data.id}/status`, { status: 'aprovada' }, medicoToken)).status, 403)
    assert.equal((await request('PATCH', `/autorizacoes/${autA.body.data.id}/status`, { status: 'aprovada' }, medicoToken)).status, 403)
    assert.equal((await request('POST', '/autorizacoes', { cirurgiaId: cirurgiaBId, convenio: 'X' }, medicoToken)).status, 403)
    assert.equal((await request('DELETE', `/autorizacoes/${autA.body.data.id}`, undefined, medicoToken)).status, 403)

    const opmeA = await request('POST', '/opme', { cirurgiaId: cirurgiaAId, item: 'Placa A', quantidade: 1 }, adminToken)
    assert.equal(opmeA.status, 201, JSON.stringify(opmeA.body))
    const opmeB = await request('POST', '/opme', { cirurgiaId: cirurgiaBId, item: 'Placa B', quantidade: 1 }, adminToken)
    assert.equal(opmeB.status, 201, JSON.stringify(opmeB.body))
    const opmeListMed = await request('GET', '/opme', undefined, medicoToken)
    assert.equal(opmeListMed.status, 200)
    const opmeIdsMed = (opmeListMed.body.data as Array<Record<string, any>>).map((o) => o.id)
    assert.ok(opmeIdsMed.includes(opmeA.body.data.id))
    assert.ok(!opmeIdsMed.includes(opmeB.body.data.id))
    assert.equal((await request('PATCH', `/opme/${opmeB.body.data.id}/status`, { status: 'aprovado' }, medicoToken)).status, 403)
    assert.equal((await request('PATCH', `/opme/${opmeA.body.data.id}/status`, { status: 'aprovado' }, medicoToken)).status, 403)
    assert.equal((await request('DELETE', `/opme/${opmeA.body.data.id}`, undefined, medicoToken)).status, 403)

    // Agenda e bloqueios: próprios processos.
    const agendaA = await request('POST', '/agenda', { cirurgiaId: cirurgiaAId, data: '2027-03-10T09:00:00.000Z' }, medicoToken)
    assert.equal(agendaA.status, 201, JSON.stringify(agendaA.body))
    const agendaB = await request('POST', '/agenda', { cirurgiaId: cirurgiaBId, data: '2027-03-11T09:00:00.000Z' }, adminToken)
    assert.equal(agendaB.status, 201, JSON.stringify(agendaB.body))
    const agendaCross = await request('POST', '/agenda', { cirurgiaId: cirurgiaBId, data: '2027-03-12T09:00:00.000Z' }, medicoToken)
    assert.equal(agendaCross.status, 400, JSON.stringify(agendaCross.body))
    const agendaListMed = await request('GET', '/agenda', undefined, medicoToken)
    assert.equal(agendaListMed.status, 200)
    const agendaIdsMed = (agendaListMed.body.data as Array<Record<string, any>>).map((a) => a.id)
        assert.ok(agendaIdsMed.includes(agendaA.body.data.id))
    assert.ok(!agendaIdsMed.includes(agendaB.body.data.id))
    assert.equal((await request('PATCH', `/agenda/${agendaB.body.data.id}/status`, { status: 'realizado' }, medicoToken)).status, 404)
    assert.equal((await request('DELETE', `/agenda/${agendaA.body.data.id}`, undefined, medicoToken)).status, 403)

    const bloqA = await request('POST', '/agenda/bloqueios', { medicoId: medicoAId, dataInicio: '2027-04-01', dataFim: '2027-04-01' }, adminToken)
    assert.equal(bloqA.status, 201, JSON.stringify(bloqA.body))
    const bloqB = await request('POST', '/agenda/bloqueios', { medicoId: medicoBId, dataInicio: '2027-04-02', dataFim: '2027-04-02' }, adminToken)
    assert.equal(bloqB.status, 201, JSON.stringify(bloqB.body))
    const bloqListMed = await request('GET', '/agenda/bloqueios', undefined, medicoToken)
    assert.equal(bloqListMed.status, 200)
    const bloqIdsMed = (bloqListMed.body.data as Array<Record<string, any>>).map((b) => b.id)
    assert.ok(bloqIdsMed.includes(bloqA.body.data.id))
    assert.ok(!bloqIdsMed.includes(bloqB.body.data.id))
    assert.equal((await request('POST', '/agenda/bloqueios', { medicoId: medicoAId, dataInicio: '2027-04-03' }, medicoToken)).status, 403)

    // Outro tenant não enxerga nada do primeiro.
    assert.equal((await request('GET', `/cirurgias/${cirurgiaAId}`, undefined, admin2RealToken)).status, 404)
    const cirAdmin2 = await request('GET', '/cirurgias', undefined, admin2RealToken)
    assert.equal(cirAdmin2.status, 200)
    assert.ok(!(cirAdmin2.body.data as Array<Record<string, any>>).some((c) => c.id === cirurgiaAId || c.id === cirurgiaBId))
    const pacAdmin2 = await request('GET', '/pacientes', undefined, admin2RealToken)
    assert.ok(!(pacAdmin2.body.data as Array<Record<string, any>>).some((p) => p.id === pacienteAId))
    console.log('   OK: médico só acessa os próprios processos; gestão/relatórios/financeiro negados; tenant isolado.')

    // ------------------------------------------------------------------
    console.log('7) Exclusão somente para administrador...')
    const medicoUserOp = await request(
      'POST',
      '/medicos',
      { nome: 'Dr. Exclusão 31', crm: '31003', uf: 'BA', especialidade: 'Ortopedia' },
      adminToken,
    )
    assert.equal(medicoUserOp.status, 201, JSON.stringify(medicoUserOp.body))
    const pacienteOp = await request(
      'POST',
      '/pacientes',
      {
        nome: 'Paciente Exclusão 31',
        sexo: 'masculino',
        dataNascimento: '1988-08-08',
        convenio: 'PLANSERV',
        celular: '71999990020',
        medicoId: medicoUserOp.body.data.id,
      },
      adminToken,
    )
    assert.equal(pacienteOp.status, 201, JSON.stringify(pacienteOp.body))
    const cirOp = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteOp.body.data.id, medicoId: medicoUserOp.body.data.id, hospital: 'H', procedimento: 'Exclusão 31' },
      adminToken,
    )
    assert.equal(cirOp.status, 201, JSON.stringify(cirOp.body))
    const cirOpId = cirOp.body.data.id as string
    const autOp = await request('POST', '/autorizacoes', { cirurgiaId: cirOpId, convenio: 'X' }, adminToken)
    const opmeOp = await request('POST', '/opme', { cirurgiaId: cirOpId, item: 'Item X' }, adminToken)
    const agendaOp = await request('POST', '/agenda', { cirurgiaId: cirOpId, data: '2027-05-05T09:00:00.000Z' }, adminToken)
    const bloqOp = await request('POST', '/agenda/bloqueios', { medicoId: medicoUserOp.body.data.id, dataInicio: '2027-05-06' }, adminToken)
    const relOp = await request('POST', '/relatorios', { nome: 'Relatório Exclusão 31', tipo: 'geral' }, operadorToken2)
    assert.equal(relOp.status, 201, JSON.stringify(relOp.body))
    const finOp = await request(
      'POST',
      '/financeiro',
      { tipo: 'receita', valor: 100, descricao: 'Lançamento Exclusão 31', data: '2026-12-31' },
      adminToken,
    )
    assert.equal(finOp.status, 201, JSON.stringify(finOp.body))

    const negadosOperador: Array<[string, string]> = [
      ['DELETE', `/cirurgias/${cirOpId}`],
      ['DELETE', `/autorizacoes/${autOp.body.data.id}`],
      ['DELETE', `/opme/${opmeOp.body.data.id}`],
      ['DELETE', `/agenda/${agendaOp.body.data.id}`],
      ['DELETE', `/agenda/bloqueios/${bloqOp.body.data.id}`],
      ['DELETE', `/relatorios/${relOp.body.data.id}`],
      ['DELETE', `/financeiro/${finOp.body.data.id}`],
      ['DELETE', `/medicos/${medicoUserOp.body.data.id}`],
      ['DELETE', `/pacientes/${pacienteOp.body.data.id}`],
      ['DELETE', '/users/me'],
      ['DELETE', `/arquivos/inexistente-31`],
    ]
    for (const [method, path] of negadosOperador) {
      const res = await request(method, path, undefined, operadorToken2)
      assert.equal(res.status, 403, `${method} ${path} deveria ser 403 para operador (${JSON.stringify(res.body)})`)
    }
    assert.equal((await request('DELETE', `/cirurgias/${cirurgiaBId}`, undefined, admin2RealToken)).status, 404, 'admin de outro tenant não exclui')
    assert.equal((await request('DELETE', `/autorizacoes/${autOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/opme/${opmeOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/agenda/${agendaOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/cirurgias/${cirOpId}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/agenda/bloqueios/${bloqOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/relatorios/${relOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/financeiro/${finOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/pacientes/${pacienteOp.body.data.id}`, undefined, adminToken)).status, 200)
    assert.equal((await request('DELETE', `/medicos/${medicoUserOp.body.data.id}`, undefined, adminToken)).status, 200)
    console.log('   OK: todos os DELETE negados para operador (403) e permitidos para o admin do tenant.')

    // ------------------------------------------------------------------
    console.log('8) Regressão básica de permissões (admin x operador)...')
    assert.equal((await request('GET', '/financeiro', undefined, operadorToken2)).status, 403)
    assert.equal((await request('GET', '/users', undefined, operadorToken2)).status, 403)
    assert.equal((await request('GET', '/users/' + operador.id + '/devices', undefined, operadorToken2)).status, 403)
    assert.equal((await request('GET', '/cirurgias/realizadas', undefined, operadorToken2)).status, 200)
    console.log('   OK: permissões do operador preservadas.')

    console.log('\n✅ TODOS OS TESTES DO LOTE 31/12 PASSARAM.')
  } finally {
    try {
      if (tenantIds.length > 0) {
        const allUsers = await tb_users.find({ $or: [{ id: { $in: accountIds } }, { ownerUserId: { $in: tenantIds } }] }).lean()
        const allIds = [...new Set([...accountIds, ...allUsers.map((u) => u.id)])]
        await tb_devices.deleteMany({ $or: [{ userId: { $in: tenantIds } }, { userAccountId: { $in: allIds } }] })
        await Promise.all([
          tb_arquivos.deleteMany({ userId: { $in: tenantIds } }),
          tb_arquivos_conteudo.deleteMany({ userId: { $in: tenantIds } }),
          tb_relatorios.deleteMany({ userId: { $in: tenantIds } }),
          tb_lancamentos.deleteMany({ userId: { $in: tenantIds } }),
          tb_bloqueios.deleteMany({ userId: { $in: tenantIds } }),
          tb_agendamentos.deleteMany({ userId: { $in: tenantIds } }),
          tb_opme.deleteMany({ userId: { $in: tenantIds } }),
          tb_autorizacoes.deleteMany({ userId: { $in: tenantIds } }),
          tb_evolucoes.deleteMany({ userId: { $in: tenantIds } }),
          tb_cirurgias.deleteMany({ userId: { $in: tenantIds } }),
          tb_pacientes.deleteMany({ userId: { $in: tenantIds } }),
          tb_medicos.deleteMany({ userId: { $in: tenantIds } }),
        ])
        await tb_users.deleteMany({ id: { $in: allIds } })
      }
    } catch (error) {
      console.error('Falha na limpeza do teste:', error)
    }
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  console.error('\n❌ TESTE DO LOTE 31/12 FALHOU:', error)
  process.exit(1)
})
