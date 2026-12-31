/**
 * Teste de integração REAL do lote de entregas do cliente (2026-12-28):
 * MongoDB (dev) + HTTP na própria API Express.
 *
 * Uso (dentro de API/):
 *   npx tsx scripts/testar-entregas-cliente.ts
 *
 * Cria usuários/médicos/pacientes/cirurgias temporários, exercita todos os
 * endpoints novos/alterados e limpa tudo ao final.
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
  process.env['VERCEL'] = '1'

  const [
    { default: app },
    mongooseModule,
    envModule,
    usersModule,
    medicosModule,
    pacientesModule,
    cirurgiasModule,
    autorizacoesModule,
    opmeModule,
    agendamentosModule,
    bloqueiosModule,
    lancamentosModule,
    relatoriosModule,
    evolucoesModule,
    devicesModule,
    http,
  ] = await Promise.all([
    import('../src/server.ts'),
    import('../src/providers/mongoose.ts'),
    import('../src/config/env.ts'),
    import('../src/domain/schemas/tb_users.ts'),
    import('../src/domain/schemas/tb_medicos.ts'),
    import('../src/domain/schemas/tb_pacientes.ts'),
    import('../src/domain/schemas/tb_cirurgias.ts'),
    import('../src/domain/schemas/tb_autorizacoes.ts'),
    import('../src/domain/schemas/tb_opme.ts'),
    import('../src/domain/schemas/tb_agendamentos.ts'),
    import('../src/domain/schemas/tb_bloqueios.ts'),
    import('../src/domain/schemas/tb_lancamentos.ts'),
    import('../src/domain/schemas/tb_relatorios.ts'),
    import('../src/domain/schemas/tb_evolucoes.ts'),
    import('../src/domain/schemas/tb_devices.ts'),
    import('node:http'),
  ])

  const { connectDB, mongoose } = mongooseModule
  const { env } = envModule
  const tb_users = usersModule.default
  const tb_medicos = medicosModule.default
  const tb_pacientes = pacientesModule.default
  const tb_cirurgias = cirurgiasModule.default
  const tb_autorizacoes = autorizacoesModule.default
  const tb_opme = opmeModule.default
  const tb_agendamentos = agendamentosModule.default
  const tb_bloqueios = bloqueiosModule.default
  const tb_lancamentos = lancamentosModule.default
  const tb_relatorios = relatoriosModule.default
  const tb_evolucoes = evolucoesModule.default
  const tb_devices = devicesModule.default

  const server: Server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const baseUrl = `http://127.0.0.1:${port}/api/v1`

  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const userIds: string[] = []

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

    const makeUser = async (suffix: string) => {
      const user = await tb_users.create({
        id: randomUUID(),
        name: `Teste Entregas ${suffix}`,
        email: `teste.entregas.${suffix}.${stamp}@example.com`,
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

    // ------------------------------------------------------------------
    console.log('1) Médicos: criação, busca por CRM, edição e exclusão segura...')
    const criarMedico = async (nome: string, crm: string, uf: string, esp: string) => {
      const res = await request('POST', '/medicos', { nome, crm, uf, especialidade: esp, telefone: '(71) 99999-0000', email: `${crm}@ex.com` }, token)
      assert.equal(res.status, 201, JSON.stringify(res.body))
      return res.body.data as { id: string; nome: string; crm: string; ativo: boolean }
    }
    const francisco = await criarMedico('Dr. Francisco Teste', '14006', 'BA', 'Ortopedia')
    const caio = await criarMedico('Dr. Caio Teste', '22333', 'BA', 'Cardiologia')
    const buscaCrm = await request('GET', `/medicos${qs({ search: '14006' })}`, undefined, token)
    assert.equal(buscaCrm.status, 200)
    assert.deepEqual((buscaCrm.body.data as Array<{ id: string }>).map((m) => m.id), [francisco.id])
    const buscaCrmMascarado = await request('GET', `/medicos${qs({ search: 'CRM 14006/BA' })}`, undefined, token)
    assert.deepEqual((buscaCrmMascarado.body.data as Array<{ id: string }>).map((m) => m.id), [francisco.id])
    const buscaEsp = await request('GET', `/medicos${qs({ search: 'cardio' })}`, undefined, token)
    assert.deepEqual((buscaEsp.body.data as Array<{ id: string }>).map((m) => m.id), [caio.id])
    const buscaOutro = await request('GET', `/medicos${qs({ search: '14006' })}`, undefined, otherToken)
    assert.equal((buscaOutro.body.data as unknown[]).length, 0)
    const filtroEsp = await request('GET', `/medicos${qs({ especialidade: 'Ortopedia', status: 'ativo' })}`, undefined, token)
    assert.deepEqual((filtroEsp.body.data as Array<{ id: string }>).map((m) => m.id), [francisco.id])

    const editMedico = await request('PUT', `/medicos/${francisco.id}`, { nome: 'Dr. Francisco Editado', telefone: '' }, token)
    assert.equal(editMedico.status, 200, JSON.stringify(editMedico.body))
    assert.equal(editMedico.body.data.nome, 'Dr. Francisco Editado')
    assert.equal(editMedico.body.data.telefone, null)
    console.log('   OK: busca por CRM (com/sem máscara), especialidade, isolamento e edição.')

    // ------------------------------------------------------------------
    console.log('2) Pacientes: CPF/carteirinha, edição, colunas enriquecidas e exclusão segura...')
    const criarPaciente = async (nome: string, cpf: string | null, carteirinha: string | null, convenio: string | null) => {
      const res = await request('POST', '/pacientes', { nome, cpf, carteirinha, convenio, dataNascimento: '1984-03-10', telefone: '(71) 98888-7777', medicoId: francisco.id }, token)
      assert.equal(res.status, 201, JSON.stringify(res.body))
      return res.body.data as { id: string; nome: string }
    }
    const marilia = await criarPaciente('Marilia Meireles Teste', '01489812598', 'CART-998877', 'BRADESCO SAUDE')
    const duplicada = await criarPaciente('Marilia Duplicada Teste', '01489812598', 'CART-000000', 'BRADESCO SAUDE')
    const buscaCpf = await request('GET', `/pacientes${qs({ search: '01489812598' })}`, undefined, token)
    assert.equal(buscaCpf.status, 200)
    assert.ok((buscaCpf.body.data as Array<{ id: string }>).some((p) => p.id === marilia.id), 'CPF sem máscara deve encontrar')
    const buscaCpfMascara = await request('GET', `/pacientes${qs({ search: '014.898.125-98' })}`, undefined, token)
    assert.ok((buscaCpfMascara.body.data as Array<{ id: string }>).some((p) => p.id === marilia.id), 'CPF com máscara deve encontrar')
    const buscaCarteirinha = await request('GET', `/pacientes${qs({ search: '998877' })}`, undefined, token)
    assert.ok((buscaCarteirinha.body.data as Array<{ id: string }>).some((p) => p.id === marilia.id), 'Carteirinha deve encontrar')
    assert.equal((buscaCarteirinha.body.data as Array<{ medicoNome?: string }>)[0]?.medicoNome, 'Dr. Francisco Editado')
    const buscaOutroPac = await request('GET', `/pacientes${qs({ search: '01489812598' })}`, undefined, otherToken)
    assert.equal((buscaOutroPac.body.data as unknown[]).length, 0)
    const editPaciente = await request('PUT', `/pacientes/${duplicada.id}`, { nome: 'Marilia Duplicada Editada', carteirinha: 'CART-111', cpf: '11122233344', convenio: null }, token)
    assert.equal(editPaciente.status, 200, JSON.stringify(editPaciente.body))
    assert.equal(editPaciente.body.data.nome, 'Marilia Duplicada Editada')
    assert.equal(editPaciente.body.data.convenio, null)
    assert.equal(editPaciente.body.data.carteirinha, 'CART-111')
    const delPaciente = await request('DELETE', `/pacientes/${duplicada.id}`, undefined, token)
    assert.equal(delPaciente.status, 200, JSON.stringify(delPaciente.body))
    console.log('   OK: busca CPF/carteirinha com e sem máscara, edição e exclusão de duplicado sem vínculo.')

    // ------------------------------------------------------------------
    console.log('3) Bloqueios por médico + período e conflito em agenda/cirurgia...')
    const criarCirurgia = async (pacienteId: string, medicoId: string, procedimento: string, dataPrevista: string | null, temOpme = false) => {
      const res = await request('POST', '/cirurgias', { pacienteId, medicoId, procedimento, hospital: 'Hospital Teste', dataPrevista, tipo: 'eletiva', temOpme }, token)
      return res
    }
    const cirF1 = await criarCirurgia(marilia.id, francisco.id, 'Artroplastia de quadril', '2026-12-20', true)
    assert.equal(cirF1.status, 201, JSON.stringify(cirF1.body))
    assert.equal(cirF1.body.data.temOpme, true)
    const cirF1Id = cirF1.body.data.id as string
    const cirF2 = await criarCirurgia(marilia.id, francisco.id, 'Cirurgia duplicada', null, false)
    assert.equal(cirF2.status, 201, JSON.stringify(cirF2.body))
    assert.equal(cirF2.body.data.temOpme, false)
    const cirF2Id = cirF2.body.data.id as string
    const cirC1 = await criarCirurgia(marilia.id, caio.id, 'Cateterismo', '2026-12-24', false)
    assert.equal(cirC1.status, 201, JSON.stringify(cirC1.body))
    const cirC1Id = cirC1.body.data.id as string

    const bloqInvalido = await request('POST', '/agenda/bloqueios', { medicoId: francisco.id, dataInicio: '2027-01-05', dataFim: '2027-01-01', turno: 'dia' }, token)
    assert.equal(bloqInvalido.status, 400)
    const bloqSemMedico = await request('POST', '/agenda/bloqueios', { dataInicio: '2027-01-01', dataFim: '2027-01-05' }, token)
    assert.equal(bloqSemMedico.status, 400)
    const bloq = await request('POST', '/agenda/bloqueios', { medicoId: francisco.id, dataInicio: '2026-12-23', dataFim: '2027-01-03', turno: 'dia', motivo: 'Férias' }, token)
    assert.equal(bloq.status, 201, JSON.stringify(bloq.body))
    const bloqId = bloq.body.data.id as string
    assert.equal(bloq.body.data.medicoNome, 'Dr. Francisco Editado')
    const bloqList = await request('GET', '/agenda/bloqueios', undefined, token)
    assert.equal(bloqList.status, 200)
    const bloqItem = (bloqList.body.data as Array<{ id: string; medicoNome: string; dataInicioLabel: string; dataFimLabel: string }>).find((b) => b.id === bloqId)
    assert.equal(bloqItem?.medicoNome, 'Dr. Francisco Editado')
    assert.equal(bloqItem?.dataInicioLabel, '2026-12-23')
    assert.equal(bloqItem?.dataFimLabel, '2027-01-03')

    const agendaBloqueada = await request('POST', '/agenda', { cirurgiaId: cirF1Id, data: '2026-12-24T13:00:00.000Z', sala: 'Sala 1' }, token)
    assert.equal(agendaBloqueada.status, 409, JSON.stringify(agendaBloqueada.body))
    assert.equal(agendaBloqueada.status === 409 && agendaBloqueada.body.code, 'AGENDA_BLOQUEADA')
    const cirurgiaBloqueada = await criarCirurgia(marilia.id, francisco.id, 'Cirurgia em bloqueio', '2026-12-24')
    assert.equal(cirurgiaBloqueada.status, 409, JSON.stringify(cirurgiaBloqueada.body))
    const updateBloqueado = await request('PUT', `/cirurgias/${cirF1Id}`, { dataPrevista: '2026-12-28' }, token)
    assert.equal(updateBloqueado.status, 409, JSON.stringify(updateBloqueado.body))
    const agendaCaioLivre = await request('POST', '/agenda', { cirurgiaId: cirC1Id, data: '2026-12-24T13:00:00.000Z', sala: 'Sala 2', observacoes: 'Caio livre' }, token)
    assert.equal(agendaCaioLivre.status, 201, JSON.stringify(agendaCaioLivre.body))
    const agendaCaioId = agendaCaioLivre.body.data.id as string
    const agendaFranciscoLivre = await request('POST', '/agenda', { cirurgiaId: cirF1Id, data: '2026-12-20T13:00:00.000Z', sala: 'Sala 1' }, token)
    assert.equal(agendaFranciscoLivre.status, 201, JSON.stringify(agendaFranciscoLivre.body))
    const agendaFranciscoId = agendaFranciscoLivre.body.data.id as string
    const agendaList = await request('GET', '/agenda', undefined, token)
    assert.equal(agendaList.status, 200)
    const agItem = (agendaList.body.data as Array<Record<string, any>>).find((a) => a.id === agendaCaioId)
    assert.equal(agItem?.pacienteNome, 'Marilia Meireles Teste')
    assert.equal(agItem?.medicoNome, 'Dr. Caio Teste')
    assert.equal(agItem?.procedimento, 'Cateterismo')
    console.log('   OK: bloqueio do Francisco não afeta Caio; conflitos por médico+período recusados; listagem enriquecida.')

    // ------------------------------------------------------------------
    console.log('4) Autorizações: cirurgia inválida vs válida, validade e listagem enriquecida...')
    const autInvalida = await request('POST', '/autorizacoes', { cirurgiaId: 'Marilia Meireles Teste', convenio: 'BRADESCO SAUDE' }, token)
    assert.equal(autInvalida.status, 400)
    assert.match(String(autInvalida.body.message), /Cirurgia não encontrada/)
    const autValida = await request('POST', '/autorizacoes', { cirurgiaId: cirF1Id, convenio: 'BRADESCO SAUDE', guia: '123456', validade: '2027-01-15', observacoes: 'obs' }, token)
    assert.equal(autValida.status, 201, JSON.stringify(autValida.body))
    const autId = autValida.body.data.id as string
    const autList = await request('GET', `/autorizacoes${qs({ cirurgiaId: cirF1Id })}`, undefined, token)
    const autItem = (autList.body.data as Array<Record<string, any>>)[0]
    assert.equal(autList.status, 200)
    assert.equal(autItem?.pacienteNome, 'Marilia Meireles Teste')
    assert.equal(autItem?.medicoNome, 'Dr. Francisco Editado')
    assert.equal(autItem?.procedimento, 'Artroplastia de quadril')
    assert.equal(autItem?.validade.slice(0, 10), '2027-01-15')
    const autStatus = await request('PATCH', `/autorizacoes/${autId}/status`, { status: 'aprovada' }, token)
    assert.equal(autStatus.status, 200)
    console.log('   OK: autorização só aceita cirurgia existente do usuário e lista com dados legíveis.')

    // ------------------------------------------------------------------
    console.log('5) Exclusão de solicitação de cirurgia (duplicada) e vínculos...')
    const delComVinculo = await request('DELETE', `/cirurgias/${cirF1Id}`, undefined, token)
    assert.equal(delComVinculo.status, 409, JSON.stringify(delComVinculo.body))
    const delDuplicada = await request('DELETE', `/cirurgias/${cirF2Id}`, undefined, token)
    assert.equal(delDuplicada.status, 200, JSON.stringify(delDuplicada.body))
    const getDuplicada = await request('GET', `/cirurgias${qs({ status: 'ativa' })}`, undefined, token)
    assert.ok(!(getDuplicada.body.data as Array<{ id: string }>).some((c) => c.id === cirF2Id))
    // vínculo OPME na cirurgia C1 para testar OPME e depois limpar
    const opmeCreate = await request('POST', '/opme', { cirurgiaId: cirC1Id, item: 'Stent', fornecedor: 'Fornecedor X', quantidade: 2 }, token)
    assert.equal(opmeCreate.status, 201, JSON.stringify(opmeCreate.body))
    const opmeId = opmeCreate.body.data.id as string
    const opmeList = await request('GET', `/opme${qs({ cirurgiaId: cirC1Id })}`, undefined, token)
    const opmeItem = (opmeList.body.data as Array<Record<string, any>>)[0]
    assert.equal(opmeItem?.pacienteNome, 'Marilia Meireles Teste')
    assert.equal(opmeItem?.procedimento, 'Cateterismo')
    console.log('   OK: duplicada excluída; cirurgia com vínculos bloqueada; OPME enriquecido.')

    // ------------------------------------------------------------------
    console.log('6) Financeiro: paciente/médico/cirurgia, edição, filtros e resumo...')
    const fin1 = await request('POST', '/financeiro', {
      tipo: 'receita', valor: 50, descricao: 'HM: hospital', data: '2026-12-30', categoria: 'Honorários',
      pacienteId: marilia.id, medicoId: francisco.id, cirurgiaId: cirF1Id,
    }, token)
    assert.equal(fin1.status, 201, JSON.stringify(fin1.body))
    assert.equal(fin1.body.data.pacienteNome, 'Marilia Meireles Teste')
    assert.equal(fin1.body.data.medicoNome, 'Dr. Francisco Editado')
    assert.equal(fin1.body.data.procedimento, 'Artroplastia de quadril')
    const finId = fin1.body.data.id as string
    const finAuto = await request('POST', '/financeiro', {
      tipo: 'despesa', valor: 20, descricao: 'Auto preenchido', data: '2026-12-21', cirurgiaId: cirC1Id,
    }, token)
    assert.equal(finAuto.status, 201, JSON.stringify(finAuto.body))
    assert.equal(finAuto.body.data.pacienteId, marilia.id)
    assert.equal(finAuto.body.data.medicoId, caio.id)
    const finAutoId = finAuto.body.data.id as string
    const finInvalido = await request('POST', '/financeiro', { tipo: 'receita', valor: 10, descricao: 'X', data: '2026-12-30', pacienteId: randomUUID() }, token)
    assert.equal(finInvalido.status, 400)
    const finEdit = await request('PUT', `/financeiro/${finId}`, {
      descricao: 'HM editado', valor: 75.5, tipo: 'despesa', data: '2026-12-29', categoria: 'Repasse', status: 'pago',
      medicoId: caio.id,
    }, token)
    assert.equal(finEdit.status, 200, JSON.stringify(finEdit.body))
    assert.equal(finEdit.body.data.descricao, 'HM editado')
    assert.equal(finEdit.body.data.valor, 75.5)
    assert.equal(finEdit.body.data.tipo, 'despesa')
    assert.equal(finEdit.body.data.status, 'pago')
    assert.equal(finEdit.body.data.medicoNome, 'Dr. Caio Teste')
    const finListMedico = await request('GET', `/financeiro${qs({ medicoId: francisco.id })}`, undefined, token)
    assert.ok(!(finListMedico.body.data as Array<{ id: string }>).some((l) => l.id === finId), 'Após editar médico, não deve aparecer no filtro do Francisco')
    const finListPac = await request('GET', `/financeiro${qs({ pacienteId: marilia.id, tipo: 'despesa' })}`, undefined, token)
    assert.ok((finListPac.body.data as Array<{ id: string }>).some((l) => l.id === finId))
    const finResumo = await request('GET', '/financeiro/resumo', undefined, token)
    assert.equal(finResumo.status, 200)
    assert.equal(finResumo.body.data.receitasPagas, 0)
    assert.equal(finResumo.body.data.despesasPagas, 75.5)
    assert.equal(finResumo.body.data.pendente, 20)
    console.log('   OK: vínculos, auto-preenchimento, edição, filtros e resumo conferem.')

    // ------------------------------------------------------------------
    console.log('7) Relatórios: geração, filtros, salvamento, busca e snapshot...')
    const relCirurgias = await request('POST', '/relatorios/gerar', { tipo: 'cirurgias', medicoId: francisco.id }, token)
    assert.equal(relCirurgias.status, 200, JSON.stringify(relCirurgias.body))
    const dadosCir = relCirurgias.body.data
    assert.equal(dadosCir.tipo, 'cirurgias')
    assert.equal(dadosCir.filtros.medicoNome, 'Dr. Francisco Editado')
    assert.equal((dadosCir.cirurgias as Array<{ numero: number }>).length, 1)
    const cirRel = dadosCir.cirurgias[0]
    assert.equal(cirRel.numero, 1)
    assert.equal(cirRel.pacienteNome, 'Marilia Meireles Teste')
    assert.equal(cirRel.medicoCrm, '14006/BA')
    assert.equal(cirRel.procedimento, 'Artroplastia de quadril')
    assert.equal(cirRel.hospital, 'Hospital Teste')
    assert.equal(cirRel.guia, '123456')
    assert.equal(cirRel.temOpme, true)
    assert.equal(cirRel.autorizacoes.length, 1)
    assert.equal(cirRel.autorizacoes[0].status, 'aprovada')
    assert.equal(cirRel.agendamentos.length, 1)
    assert.equal(cirRel.pacienteCpf, '01489812598')
    const jsonCir = JSON.stringify(dadosCir)
    assert.ok(!jsonCir.includes(cirF1Id), 'Relatório não deve expor IDs técnicos')

    const relFinanceiro = await request('POST', '/relatorios/gerar', { tipo: 'financeiro', dataInicio: '2026-12-29', dataFim: '2026-12-30', pacienteId: marilia.id }, token)
    assert.equal(relFinanceiro.status, 200, JSON.stringify(relFinanceiro.body))
    assert.equal((relFinanceiro.body.data.financeiro as unknown[]).length, 1)
    assert.equal(relFinanceiro.body.data.financeiro[0].descricao, 'HM editado')
    assert.equal(relFinanceiro.body.data.resumo.despesas, 75.5)

    const relAutorizacoes = await request('POST', '/relatorios/gerar', { tipo: 'autorizacoes', medicoId: francisco.id }, token)
    assert.equal(relAutorizacoes.status, 200)
    assert.equal((relAutorizacoes.body.data.autorizacoes as unknown[]).length, 1)
    assert.equal(relAutorizacoes.body.data.autorizacoes[0].pacienteNome, 'Marilia Meireles Teste')

    const relGeral = await request('POST', '/relatorios/gerar', { tipo: 'geral' }, token)
    assert.equal(relGeral.status, 200)
    assert.ok(Array.isArray(relGeral.body.data.cirurgias))
    assert.ok(Array.isArray(relGeral.body.data.financeiro))
    assert.ok(Array.isArray(relGeral.body.data.autorizacoes))

    const relFiltroInvalido = await request('POST', '/relatorios/gerar', { tipo: 'cirurgias', medicoId: randomUUID() }, token)
    assert.equal(relFiltroInvalido.status, 400)

    const relUma = await request('GET', `/relatorios/cirurgia/${cirF1Id}`, undefined, token)
    assert.equal(relUma.status, 200, JSON.stringify(relUma.body))
    assert.equal(relUma.body.data.cirurgias.length, 1)
    assert.equal(relUma.body.data.cirurgias[0].procedimento, 'Artroplastia de quadril')
    const relUmaOutro = await request('GET', `/relatorios/cirurgia/${cirF1Id}`, undefined, otherToken)
    assert.equal(relUmaOutro.status, 404)

    const salvar1 = await request('POST', '/relatorios', {
      nome: 'Semanal Dr. Francisco', descricao: 'Cirurgias da semana',
      tipo: 'cirurgias', medicoId: francisco.id, pacienteId: marilia.id, dataInicio: '2026-12-20', dataFim: '2026-12-26',
    }, token)
    assert.equal(salvar1.status, 201, JSON.stringify(salvar1.body))
    const relId1 = salvar1.body.data.id as string
    assert.equal(salvar1.body.data.medicoNome, 'Dr. Francisco Editado')
    assert.equal(salvar1.body.data.pacienteNome, 'Marilia Meireles Teste')
    assert.equal(salvar1.body.data.periodoInicio.slice(0, 10), '2026-12-20')
    assert.equal(salvar1.body.data.periodoFim.slice(0, 10), '2026-12-26')
    assert.equal(salvar1.body.data.dados.cirurgias.length, 1)

    const salvar2 = await request('POST', '/relatorios', { nome: 'Financeiro dezembro', tipo: 'financeiro' }, token)
    assert.equal(salvar2.status, 201, JSON.stringify(salvar2.body))
    const relId2 = salvar2.body.data.id as string

    const buscaTexto = await request('GET', `/relatorios${qs({ search: 'semanal' })}`, undefined, token)
    assert.deepEqual((buscaTexto.body.data as Array<{ id: string }>).map((r) => r.id), [relId1])
    assert.equal((buscaTexto.body.data as Array<Record<string, unknown>>)[0]?.['dados'], undefined, 'Lista não deve trazer snapshot pesado')
    const buscaMedico = await request('GET', `/relatorios${qs({ medicoId: francisco.id })}`, undefined, token)
    assert.deepEqual((buscaMedico.body.data as Array<{ id: string }>).map((r) => r.id), [relId1])
    const buscaPaciente = await request('GET', `/relatorios${qs({ pacienteId: marilia.id })}`, undefined, token)
    assert.deepEqual((buscaPaciente.body.data as Array<{ id: string }>).map((r) => r.id), [relId1])
    const buscaData = await request('GET', `/relatorios${qs({ dataInicio: '2026-12-22', dataFim: '2026-12-24' })}`, undefined, token)
    assert.deepEqual((buscaData.body.data as Array<{ id: string }>).map((r) => r.id), [relId1])
    const buscaOutroRel = await request('GET', `/relatorios${qs({ search: 'semanal' })}`, undefined, otherToken)
    assert.equal((buscaOutroRel.body.data as unknown[]).length, 0)
    const getRel = await request('GET', `/relatorios/${relId1}`, undefined, token)
    assert.equal(getRel.status, 200)
    assert.equal(getRel.body.data.dados.cirurgias.length, 1)
    const getRelOutro = await request('GET', `/relatorios/${relId1}`, undefined, otherToken)
    assert.equal(getRelOutro.status, 404)
    console.log('   OK: geração por tipo/filtro, snapshot e buscas por texto/data/médico/paciente.')

    // ------------------------------------------------------------------
    console.log('8) Limpeza de vínculos e exclusões...')
    const delRel = await request('DELETE', `/relatorios/${relId1}`, undefined, token)
    assert.equal(delRel.status, 200)
    const delRel2 = await request('DELETE', `/relatorios/${relId2}`, undefined, token)
    assert.equal(delRel2.status, 200)
    const listaRelFinal = await request('GET', '/relatorios', undefined, token)
    assert.equal((listaRelFinal.body.data as unknown[]).length, 0)

    // remove vínculos da cirurgia F1 (autorização + agendamento) e C1 (opme + agendamento)
    assert.equal((await request('DELETE', `/autorizacoes/${autId}`, undefined, token)).status, 200)
    assert.equal((await request('DELETE', `/agenda/${agendaFranciscoId}`, undefined, token)).status, 200)
    assert.equal((await request('DELETE', `/agenda/${agendaCaioId}`, undefined, token)).status, 200)
    assert.equal((await request('DELETE', `/opme/${opmeId}`, undefined, token)).status, 200)
    assert.equal((await request('DELETE', `/financeiro/${finId}`, undefined, token)).status, 200)
    assert.equal((await request('DELETE', `/financeiro/${finAutoId}`, undefined, token)).status, 200)
    const delCirF1 = await request('DELETE', `/cirurgias/${cirF1Id}`, undefined, token)
    assert.equal(delCirF1.status, 200, JSON.stringify(delCirF1.body))
    // paciente com cirurgia ainda existente (C1) não pode ser excluído
    const delPacVinculo = await request('DELETE', `/pacientes/${marilia.id}`, undefined, token)
    assert.equal(delPacVinculo.status, 409)
    const delCirC1 = await request('DELETE', `/cirurgias/${cirC1Id}`, undefined, token)
    assert.equal(delCirC1.status, 200, JSON.stringify(delCirC1.body))
    const delPac = await request('DELETE', `/pacientes/${marilia.id}`, undefined, token)
    assert.equal(delPac.status, 200, JSON.stringify(delPac.body))
    const delMedVinculo = await request('DELETE', `/medicos/${caio.id}`, undefined, token)
    assert.equal(delMedVinculo.status, 200, JSON.stringify(delMedVinculo.body))
    const delMedOk = await request('DELETE', `/medicos/${francisco.id}`, undefined, token)
    assert.equal(delMedOk.status, 200, JSON.stringify(delMedOk.body))
    assert.equal((await request('DELETE', `/agenda/bloqueios/${bloqId}`, undefined, token)).status, 200)
    console.log('   OK: vínculos removidos e exclusões respeitando regras.')

    console.log('\n✅ TODOS OS TESTES DO LOTE DE ENTREGAS PASSARAM.')
  } finally {
    try {
      for (const userId of userIds) {
        await Promise.all([
          tb_relatorios.deleteMany({ userId }),
          tb_lancamentos.deleteMany({ userId }),
          tb_bloqueios.deleteMany({ userId }),
          tb_agendamentos.deleteMany({ userId }),
          tb_opme.deleteMany({ userId }),
          tb_autorizacoes.deleteMany({ userId }),
          tb_evolucoes.deleteMany({ userId }),
          tb_cirurgias.deleteMany({ userId }),
          tb_pacientes.deleteMany({ userId }),
          tb_medicos.deleteMany({ userId }),
        ])
        await tb_users.deleteOne({ id: userId })
      }
    } catch (error) {
      console.error('Falha na limpeza do teste:', error)
    }
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  console.error('\n❌ TESTE DO LOTE DE ENTREGAS FALHOU:', error)
  process.exit(1)
})
