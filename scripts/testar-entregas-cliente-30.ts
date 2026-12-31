/**
 * Teste de integração REAL do lote de pedidos da cliente (2026-12-30):
 * MongoDB (dev) + HTTP na própria API Express.
 *
 * Uso (dentro de API/):
 *   npx tsx scripts/testar-entregas-cliente-30.ts
 *
 * Cobre: formulário de Solicitação de cirurgia em página única (campos novos,
 * rascunho, validação de envio, OPME sincronizado), sugestões de preenchimento,
 * permissões (exclusão de médico/paciente e Financeiro só admin), ocultação de
 * valores financeiros/repasse para não-admin e anexos vinculados à cirurgia.
 */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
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
    arquivosModule,
    arquivosConteudoModule,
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
    import('../src/domain/schemas/tb_arquivos.ts'),
    import('../src/domain/schemas/tb_arquivos_conteudo.ts'),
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
  const tb_arquivos = arquivosModule.default
  const tb_arquivos_conteudo = arquivosConteudoModule.default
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

    const makeUser = async (suffix: string, type: 'admin' | 'user' | 'assistent') => {
      const user = await tb_users.create({
        id: randomUUID(),
        name: `Teste 30 ${suffix}`,
        email: `teste.entregas30.${suffix}.${stamp}@example.com`,
        passwordHash: 'invalido-teste',
        type,
        status: 'active',
        emailVerified: true,
        plan: 'pro',
      })
      userIds.push(user.id)
      // Dispositivo já autorizado: o teste injeta o JWT diretamente, sem passar pelo 2FA.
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
      const token = jwt.sign({ sub: user.id, type, did: deviceId }, env.JWT_KEY, { expiresIn: '1h' })
      return { user, token }
    }

    const admin = await makeUser('admin', 'admin')
    const operador = await makeUser('user', 'user')
    const assistente = await makeUser('assistente', 'assistent')

    const criarMedico = async (token: string, nome: string, crm: string) => {
      const res = await request('POST', '/medicos', { nome, crm, uf: 'BA', especialidade: 'Ortopedia' }, token)
      assert.equal(res.status, 201, JSON.stringify(res.body))
      return res.body.data as { id: string; nome: string }
    }

    const criarPaciente = async (token: string, nome: string) => {
      const res = await request(
        'POST',
        '/pacientes',
        {
          nome,
          cpf: '01489812598',
          rne: 'RNE-123',
          passaporte: 'PASS-456',
          sexo: 'feminino',
          dataNascimento: '1984-03-10',
          convenio: 'BRADESCO SAÚDE',
          plano: 'Apartamento',
          carteirinha: 'CART-998877',
          email: 'marilia@example.com',
          telefone: '(71) 3333-4444',
          celular: '(71) 98888-7777',
          whatsapp: '(71) 98888-7777',
        },
        token,
      )
      assert.equal(res.status, 201, JSON.stringify(res.body))
      return res.body.data as { id: string; nome: string }
    }

    // ------------------------------------------------------------------
    console.log('1) Paciente: campos novos (sexo, RNE, passaporte, plano, contatos) salvos e editáveis...')
    const medicoAdmin = await criarMedico(admin.token, 'Dra. Ana 30', '30001')
    const pacienteAdmin = await criarPaciente(admin.token, 'Marilia 30 Teste')
    const buscaPac = await request('GET', `/pacientes${qs({ search: '01489812598' })}`, undefined, admin.token)
    assert.equal(buscaPac.status, 200)
    const pacItem = (buscaPac.body.data as Array<Record<string, any>>).find((p) => p.id === pacienteAdmin.id)
    assert.equal(pacItem?.sexo, 'feminino')
    assert.equal(pacItem?.rne, 'RNE-123')
    assert.equal(pacItem?.passaporte, 'PASS-456')
    assert.equal(pacItem?.plano, 'Apartamento')
    assert.equal(pacItem?.email, 'marilia@example.com')
    assert.equal(pacItem?.celular, '(71) 98888-7777')
    assert.equal(pacItem?.whatsapp, '(71) 98888-7777')
    const editPac = await request(
      'PUT',
      `/pacientes/${pacienteAdmin.id}`,
      { sexo: 'outro', plano: 'Enfermaria', celular: '(71) 97777-6666' },
      admin.token,
    )
    assert.equal(editPac.status, 200, JSON.stringify(editPac.body))
    assert.equal(editPac.body.data.sexo, 'outro')
    assert.equal(editPac.body.data.plano, 'Enfermaria')
    assert.equal(editPac.body.data.celular, '(71) 97777-6666')
    console.log('   OK: campos novos persistidos, devolvidos e editáveis.')

    // ------------------------------------------------------------------
    console.log('2) Solicitação de cirurgia: rascunho, validação de envio, campos do formulário e OPME...')
    const draft = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteAdmin.id, medicoId: medicoAdmin.id, rascunho: true, tecnica: 'Tecnica do rascunho' },
      admin.token,
    )
    assert.equal(draft.status, 201, JSON.stringify(draft.body))
    assert.equal(draft.body.data.rascunho, true)
    assert.equal(draft.body.data.procedimento, '', 'Rascunho não deve gravar "Rascunho" como procedimento')
    const cirurgiaId = draft.body.data.id as string

    // Lote 31/12: o envio reduzido passou a exigir apenas hospital, paciente
    // (nome/sexo/nascimento/convênio/celular) — sem hospital deve recusar.
    const criarSemHospital = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteAdmin.id, medicoId: medicoAdmin.id, procedimento: 'Teste', validarCompleto: true },
      admin.token,
    )
    assert.equal(criarSemHospital.status, 400, JSON.stringify(criarSemHospital.body))
    assert.match(String(criarSemHospital.body.message), /hospital/i)

    const resumoComRascunho = await request('GET', '/cirurgias/solicitacoes/resumo', undefined, admin.token)
    assert.equal(resumoComRascunho.status, 200)
    assert.equal(resumoComRascunho.body.data.total, 0, 'Rascunho não deve contar no resumo de solicitações')

    const getDraft = await request('GET', `/cirurgias/${cirurgiaId}`, undefined, admin.token)
    assert.equal(getDraft.status, 200, JSON.stringify(getDraft.body))
    assert.equal(getDraft.body.data.rascunho, true)

    // Rascunho também não entra em relatórios (nem autorizações/lançamentos vinculados a ele).
    const draftRel = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteAdmin.id, medicoId: medicoAdmin.id, rascunho: true, tecnica: 'Tecnica rascunho rel' },
      admin.token,
    )
    assert.equal(draftRel.status, 201, JSON.stringify(draftRel.body))
    assert.equal(draftRel.body.data.procedimento, '', 'Técnica não deve virar procedimento de rascunho')
    const draftRelId = draftRel.body.data.id as string
    await tb_autorizacoes.create({
      id: randomUUID(),
      userId: admin.user.id,
      cirurgiaId: draftRelId,
      convenio: 'Convenio Rascunho',
      status: 'pendente',
      validade: new Date('2027-01-01'),
      guia: 'GUIA-RASCUNHO',
      observacoes: null,
    })
    await tb_lancamentos.create({
      id: randomUUID(),
      userId: admin.user.id,
      tipo: 'receita',
      valor: 777,
      descricao: 'Lancamento de rascunho',
      categoria: 'Honorarios',
      data: new Date('2026-12-30'),
      status: 'pendente',
      cirurgiaId: draftRelId,
    })
    const relSoRascunho = await request('POST', '/relatorios/gerar', { tipo: 'geral' }, admin.token)
    assert.equal(relSoRascunho.status, 200, JSON.stringify(relSoRascunho.body))
    assert.equal((relSoRascunho.body.data.cirurgias as unknown[]).length, 0, 'Rascunho não deve entrar em relatórios')
    assert.equal((relSoRascunho.body.data.autorizacoes as unknown[]).length, 0, 'Autorização de rascunho não deve entrar em relatórios')
    assert.ok(
      !(relSoRascunho.body.data.financeiro as Array<Record<string, any>>).some((f) => f.descricao === 'Lancamento de rascunho'),
      'Lançamento de rascunho não deve entrar em relatórios',
    )
    // Remove o rascunho auxiliar (e vínculos) para não interferir nos passos seguintes.
    await tb_autorizacoes.deleteMany({ userId: admin.user.id, cirurgiaId: draftRelId })
    await tb_lancamentos.deleteMany({ userId: admin.user.id, cirurgiaId: draftRelId })
    assert.equal((await request('DELETE', `/cirurgias/${draftRelId}`, undefined, admin.token)).status, 200)

    const envioIncompleto = await request(
      'PUT',
      `/cirurgias/${cirurgiaId}`,
      { rascunho: false, validarCompleto: true },
      admin.token,
    )
    assert.equal(envioIncompleto.status, 400, JSON.stringify(envioIncompleto.body))
    assert.match(String(envioIncompleto.body.message), /hospital/i)

    const formCompleto = {
      rascunho: false,
      validarCompleto: true,
      hospital: 'Hospital Mater Dei',
      dataPrevista: '2027-02-10',
      horaPrevista: '8:30',
      duracao: '2h',
      bloco: 'Bloco 2',
      tecnica: 'Vídeo',
      regiao: 'Joelho direito',
      observacoesMedico: 'Jejum de 8h',
      regime: 'Internação',
      diarias: '1',
      procedencia: 'Domiciliar',
      codigoAtendimento: 'AT-0001',
      acomodacao: 'Apartamento',
      classificacaoGestacional: 'Não se aplica',
      idadeGestacional: '',
      alergicoLatex: true,
      necessidadesEspeciais: false,
      tipo: 'urgencia',
      solicitacao: 'em_analise',
      temOpme: true,
      procedimentos: [
        { nome: 'Artroscopia do joelho', particular: false, lateralidade: 'Direita', quantidade: 1 },
        { nome: 'Meniscectomia', particular: true, lateralidade: 'Direita', quantidade: 2 },
      ],
      indicacaoClinica: 'Dor crônica no joelho direito',
      equipamentos: [{ equipamento: 'Arco cirúrgico', observacoes: 'Uso durante todo o ato', quantidade: 1 }],
      sangue: [{ item: 'Hemácias', quantidade: 2 }],
      caixas: [{ caixa: 'Caixa 1', observacoes: 'Instrumental básico', quantidade: 1 }],
      opme: [{ item: 'Placa', descricao: 'Titânio', quantidade: 2, fornecedor: 'Fornecedor A' }],
    }
    const salvo = await request('PUT', `/cirurgias/${cirurgiaId}`, formCompleto, admin.token)
    assert.equal(salvo.status, 200, JSON.stringify(salvo.body))
    const c = salvo.body.data
    assert.equal(c.rascunho, false)
    assert.equal(c.hospital, 'Hospital Mater Dei')
    assert.equal(c.horaPrevista, '08:30')
    assert.equal(c.duracao, '2h')
    assert.equal(c.bloco, 'Bloco 2')
    assert.equal(c.tecnica, 'Vídeo')
    assert.equal(c.regiao, 'Joelho direito')
    assert.equal(c.observacoesMedico, 'Jejum de 8h')
    assert.equal(c.regime, 'Internação')
    assert.equal(c.diarias, '1')
    assert.equal(c.procedencia, 'Domiciliar')
    assert.equal(c.codigoAtendimento, 'AT-0001')
    assert.equal(c.acomodacao, 'Apartamento')
    assert.equal(c.classificacaoGestacional, 'Não se aplica')
    assert.equal(c.alergicoLatex, true)
    assert.equal(c.necessidadesEspeciais, false)
    assert.equal(c.tipo, 'urgencia')
    assert.equal(c.solicitacao, 'em_analise')
    assert.equal(c.procedimento, 'Artroscopia do joelho')
    assert.equal(c.procedimentos.length, 2)
    assert.equal(c.procedimentos[1].particular, true)
    assert.equal(c.procedimentos[1].quantidade, 2)
    assert.equal(c.indicacaoClinica, 'Dor crônica no joelho direito')
    assert.equal(c.equipamentos[0].equipamento, 'Arco cirúrgico')
    assert.equal(c.sangue[0].item, 'Hemácias')
    assert.equal(c.sangue[0].quantidade, 2)
    assert.equal(c.caixas[0].caixa, 'Caixa 1')

    const opmeList1 = await request('GET', `/opme${qs({ cirurgiaId })}`, undefined, admin.token)
    assert.equal(opmeList1.status, 200)
    assert.equal((opmeList1.body.data as unknown[]).length, 1)
    const opmeItem1 = (opmeList1.body.data as Array<Record<string, any>>)[0]
    assert.equal(opmeItem1.item, 'Placa')
    assert.equal(opmeItem1.descricao, 'Titânio')
    assert.equal(opmeItem1.quantidade, 2)
    assert.equal(opmeItem1.fornecedor, 'Fornecedor A')
    const opmeStatus = await request('PATCH', `/opme/${opmeItem1.id}/status`, { status: 'aprovado' }, admin.token)
    assert.equal(opmeStatus.status, 200, JSON.stringify(opmeStatus.body))

    // Reenvio: mantém o item inalterado (e o status), atualiza descrição e adiciona outro.
    const reenvio = await request(
      'PUT',
      `/cirurgias/${cirurgiaId}`,
      {
        ...formCompleto,
        opme: [
          { item: 'Placa', descricao: 'Titânio premium', quantidade: 2, fornecedor: 'Fornecedor A' },
          { item: 'Parafuso', descricao: '3,5 mm', quantidade: 4, fornecedor: 'Fornecedor B' },
        ],
      },
      admin.token,
    )
    assert.equal(reenvio.status, 200, JSON.stringify(reenvio.body))
    const opmeList2 = await request('GET', `/opme${qs({ cirurgiaId })}`, undefined, admin.token)
    const opmeItens2 = opmeList2.body.data as Array<Record<string, any>>
    assert.equal(opmeItens2.length, 2)
    const placa = opmeItens2.find((o) => o.item === 'Placa')
    assert.equal(placa?.id, opmeItem1.id, 'Item inalterado deve ser preservado')
    assert.equal(placa?.status, 'aprovado', 'Status do item inalterado deve ser preservado')
    assert.equal(placa?.descricao, 'Titânio premium')
    assert.ok(opmeItens2.some((o) => o.item === 'Parafuso' && o.fornecedor === 'Fornecedor B'))

    const invalidoSemProc = await request(
      'PUT',
      `/cirurgia-id-inexistente-${cirurgiaId}`,
      {},
      admin.token,
    )
    assert.equal(invalidoSemProc.status, 404)

    // Lote 31/12: procedimentos e alergia ao látex deixaram de ser obrigatórios no envio.
    const semProcedimentos = await request(
      'PUT',
      `/cirurgias/${cirurgiaId}`,
      { procedimentos: [], validarCompleto: true, rascunho: false },
      admin.token,
    )
    assert.equal(semProcedimentos.status, 200, JSON.stringify(semProcedimentos.body))
    assert.equal(semProcedimentos.body.data.procedimentos.length, 0)

    const semLatex = await request(
      'PUT',
      `/cirurgias/${cirurgiaId}`,
      { alergicoLatex: null },
      admin.token,
    )
    assert.equal(semLatex.status, 200, JSON.stringify(semLatex.body))
    assert.equal(semLatex.body.data.alergicoLatex, null)

    // Restaura o formulário completo para os passos seguintes (OPME/reenvio).
    const restaura = await request(
      'PUT',
      `/cirurgias/${cirurgiaId}`,
      { procedimentos: formCompleto.procedimentos, alergicoLatex: true },
      admin.token,
    )
    assert.equal(restaura.status, 200, JSON.stringify(restaura.body))
    console.log('   OK: rascunho não conta no resumo, envio valida obrigatórios, campos e OPME sincronizados.')

    // ------------------------------------------------------------------
    console.log('3) Sugestões de preenchimento (hospital, procedimento, material, fornecedor, status)...')
    const sug = await request('GET', '/cirurgias/sugestoes', undefined, admin.token)
    assert.equal(sug.status, 200, JSON.stringify(sug.body))
    assert.ok(sug.body.data.hospitais.includes('Hospital Mater Dei'))
    assert.ok(sug.body.data.procedimentos.includes('Artroscopia do joelho'))
    assert.ok(sug.body.data.procedimentos.includes('Meniscectomia'))
    assert.ok(sug.body.data.tecnicas.includes('Vídeo'))
    assert.ok(sug.body.data.regioes.includes('Joelho direito'))
    assert.ok(sug.body.data.blocos.includes('Bloco 2'))
    assert.ok(sug.body.data.materiais.includes('Placa'))
    assert.ok(sug.body.data.materiais.includes('Parafuso'))
    assert.ok(sug.body.data.fornecedores.includes('Fornecedor A'))
    assert.ok(sug.body.data.fornecedores.includes('Fornecedor B'))
    assert.ok(sug.body.data.convenios.includes('BRADESCO SAÚDE'))
    assert.ok(sug.body.data.status.includes('pendente'))
    assert.ok(sug.body.data.status.includes('cancelada'))
    assert.ok(Array.isArray(sug.body.data.statusOpcoes) && sug.body.data.statusOpcoes[0].codigo && sug.body.data.statusOpcoes[0].rotulo)
    assert.ok(Array.isArray(sug.body.data.medicos) && sug.body.data.medicos.some((m: { nome: string }) => m.nome === 'Dra. Ana 30'))
    const sugOutro = await request('GET', '/cirurgias/sugestoes', undefined, operador.token)
    assert.equal(sugOutro.status, 200)
    assert.equal((sugOutro.body.data.hospitais as unknown[]).length, 0)
    console.log('   OK: sugestões trazem histórico do usuário e respeitam o isolamento.')

    // ------------------------------------------------------------------
    console.log('4) Permissões: exclusão de médico/paciente e Financeiro só admin...')
    const medicoOperador = await criarMedico(operador.token, 'Dr. Operador 30', '30002')
    const pacienteOperador = await criarPaciente(operador.token, 'Paciente Operador 30')
    assert.equal((await request('DELETE', `/medicos/${medicoOperador.id}`, undefined, operador.token)).status, 403)
    assert.equal((await request('DELETE', `/pacientes/${pacienteOperador.id}`, undefined, operador.token)).status, 403)

    const medicoAssistente = await criarMedico(assistente.token, 'Dr. Assistente 30', '30003')
    const pacienteAssistente = await criarPaciente(assistente.token, 'Paciente Assistente 30')
    assert.equal((await request('DELETE', `/medicos/${medicoAssistente.id}`, undefined, assistente.token)).status, 403)
    assert.equal((await request('DELETE', `/pacientes/${pacienteAssistente.id}`, undefined, assistente.token)).status, 403)

    // assistent também não acessa Realizadas/cobrança e não marca realizada/faturada.
    const cirAssist = await request(
      'POST',
      '/cirurgias',
      { pacienteId: pacienteAssistente.id, medicoId: medicoAssistente.id, procedimento: 'Cirurgia Assistente', dataPrevista: '2027-02-12' },
      assistente.token,
    )
    assert.equal(cirAssist.status, 201, JSON.stringify(cirAssist.body))
    const cirAssistId = cirAssist.body.data.id as string
    assert.equal((await request('GET', '/cirurgias/realizadas', undefined, assistente.token)).status, 403)
    assert.equal((await request('GET', '/cirurgias/realizadas/resumo', undefined, assistente.token)).status, 403)
    assert.equal((await request('PATCH', `/cirurgias/${cirAssistId}/cobranca`, { cobranca: 'paga' }, assistente.token)).status, 403)
    assert.equal((await request('PATCH', `/cirurgias/${cirAssistId}/solicitacao`, { solicitacao: 'realizada' }, assistente.token)).status, 403)
    assert.equal((await request('PATCH', `/cirurgias/${cirAssistId}/solicitacao`, { solicitacao: 'em_analise' }, assistente.token)).status, 200)
    assert.equal((await request('DELETE', `/cirurgias/${cirAssistId}`, undefined, assistente.token)).status, 403, 'assistent não exclui cirurgia')

    for (const conta of [operador, assistente]) {
      assert.equal((await request('GET', '/financeiro', undefined, conta.token)).status, 403)
      assert.equal((await request('GET', '/financeiro/resumo', undefined, conta.token)).status, 403)
      const postFin = await request('POST', '/financeiro', { tipo: 'receita', valor: 10, descricao: 'X', data: '2026-12-30' }, conta.token)
      assert.equal(postFin.status, 403)
    }
    const finAdmin = await request(
      'POST',
      '/financeiro',
      { tipo: 'receita', valor: 500, descricao: 'Honorário sigiloso', data: '2026-12-30', categoria: 'Honorários' },
      admin.token,
    )
    assert.equal(finAdmin.status, 201, JSON.stringify(finAdmin.body))
    const resumoAdmin = await request('GET', '/financeiro/resumo', undefined, admin.token)
    assert.equal(resumoAdmin.status, 200)
    console.log('   OK: user/assistent recebem 403 ao excluir médico/paciente e ao acessar Financeiro; admin acessa.')

    // ------------------------------------------------------------------
    console.log('5) Valores dos médicos/repasse ocultos para não-admin...')
    const cirOp = await request(
      'POST',
      '/cirurgias',
      {
        pacienteId: pacienteOperador.id,
        medicoId: medicoOperador.id,
        procedimento: 'Cirurgia Operador',
        hospital: 'Hospital Op',
        dataPrevista: '2027-02-11',
        repasse: 'HOSPITAL',
        solicitacao: 'pendente',
      },
      operador.token,
    )
    assert.equal(cirOp.status, 201, JSON.stringify(cirOp.body))
    assert.equal(cirOp.body.data.repasse, null, 'repasse enviado por não-admin deve ser ignorado')
    const cirOpId = cirOp.body.data.id as string
    const cirOpDb = await tb_cirurgias.findOne({ id: cirOpId, userId: operador.user.id }).lean()
    assert.equal(cirOpDb?.repasse, null)

    // Simula dado legado com repasse preenchido para garantir a redação na leitura.
    await tb_cirurgias.updateOne({ id: cirOpId, userId: operador.user.id }, { $set: { repasse: 'COOPER' } })
    const getOp = await request('GET', `/cirurgias/${cirOpId}`, undefined, operador.token)
    assert.equal(getOp.status, 200)
    assert.equal(getOp.body.data.repasse, null)
    const listOp = await request('GET', '/cirurgias', undefined, operador.token)
    assert.ok((listOp.body.data as Array<Record<string, any>>).every((x) => x.repasse === null))
    const putOp = await request('PUT', `/cirurgias/${cirOpId}`, { repasse: 'TENTATIVA', observacoes: 'ok' }, operador.token)
    assert.equal(putOp.status, 200, JSON.stringify(putOp.body))
    assert.equal(putOp.body.data.repasse, null)
    assert.equal((await tb_cirurgias.findOne({ id: cirOpId, userId: operador.user.id }).lean())?.repasse, 'COOPER')
    const avancarOp = await request('PATCH', `/cirurgias/${cirOpId}/solicitacao`, { solicitacao: 'em_analise' }, operador.token)
    assert.equal(avancarOp.status, 200, JSON.stringify(avancarOp.body))
    assert.equal(avancarOp.body.data.repasse, null)
    const cobrancaOp = await request('PATCH', `/cirurgias/${cirOpId}/cobranca`, { cobranca: 'faturada' }, operador.token)
    assert.equal(cobrancaOp.status, 200, JSON.stringify(cobrancaOp.body))
    assert.equal(cobrancaOp.body.data.repasse, null)
    const solicitacoesOp = await request('GET', '/cirurgias/solicitacoes', undefined, operador.token)
    assert.ok((solicitacoesOp.body.data as Array<Record<string, any>>).every((x) => x.repasse === null))
    const realizadasOp = await request('GET', '/cirurgias/realizadas', undefined, operador.token)
    assert.ok((realizadasOp.body.data as Array<Record<string, any>>).every((x) => x.repasse === null))

    // Admin continua vendo o repasse.
    const repasseAdmin = await request('PUT', `/cirurgias/${cirurgiaId}`, { repasse: 'HOSPITAL' }, admin.token)
    assert.equal(repasseAdmin.status, 200, JSON.stringify(repasseAdmin.body))
    assert.equal(repasseAdmin.body.data.repasse, 'HOSPITAL')
    const getAdmin = await request('GET', `/cirurgias/${cirurgiaId}`, undefined, admin.token)
    assert.equal(getAdmin.body.data.repasse, 'HOSPITAL')
    console.log('   OK: repasse de não-admin é ignorado ao gravar e redigido em todas as leituras; admin vê.')

    // ------------------------------------------------------------------
    console.log('6) Relatórios: financeiro restrito ao admin e redação para não-admin...')
    const finDespesa = await request(
      'POST',
      '/financeiro',
      { tipo: 'despesa', valor: 120, descricao: 'Custo sigiloso', data: '2026-12-30', categoria: 'Materiais' },
      admin.token,
    )
    assert.equal(finDespesa.status, 201, JSON.stringify(finDespesa.body))

    // Lançamento existente no tenant do operador (simulado) não pode vazar no relatório.
    await tb_lancamentos.create({
      id: randomUUID(),
      userId: operador.user.id,
      tipo: 'receita',
      valor: 9999,
      descricao: 'Lançamento secreto do operador',
      data: new Date('2026-12-30'),
      status: 'pago',
      categoria: 'Honorários',
    })

    const gerarFinAdmin = await request('POST', '/relatorios/gerar', { tipo: 'financeiro' }, admin.token)
    assert.equal(gerarFinAdmin.status, 200, JSON.stringify(gerarFinAdmin.body))
    assert.equal(gerarFinAdmin.body.data.financeiro.length, 2)
    assert.equal(gerarFinAdmin.body.data.resumo.receitas, 500)
    assert.equal(gerarFinAdmin.body.data.resumo.despesas, 120)

    const gerarFinOp = await request('POST', '/relatorios/gerar', { tipo: 'financeiro' }, operador.token)
    assert.equal(gerarFinOp.status, 403)
    const gerarFinAssist = await request('POST', '/relatorios/gerar', { tipo: 'financeiro' }, assistente.token)
    assert.equal(gerarFinAssist.status, 403)

    const gerarGeralAdmin = await request('POST', '/relatorios/gerar', { tipo: 'geral' }, admin.token)
    assert.equal(gerarGeralAdmin.status, 200, JSON.stringify(gerarGeralAdmin.body))
    assert.ok(Array.isArray(gerarGeralAdmin.body.data.financeiro))
    const cirAdminRel = (gerarGeralAdmin.body.data.cirurgias as Array<Record<string, any>>).find(
      (x) => x.numero && x.procedimento === 'Artroscopia do joelho',
    )
    assert.equal(cirAdminRel?.repasse, 'HOSPITAL')
    assert.equal(gerarGeralAdmin.body.data.resumo.receitas, 500)

    const gerarGeralOp = await request('POST', '/relatorios/gerar', { tipo: 'geral' }, operador.token)
    assert.equal(gerarGeralOp.status, 200, JSON.stringify(gerarGeralOp.body))
    const dadosOp = gerarGeralOp.body.data
    assert.equal(dadosOp.financeiro, undefined, 'Não-admin não recebe lançamentos')
    assert.equal(dadosOp.resumo.receitas, undefined)
    assert.equal(dadosOp.resumo.despesas, undefined)
    assert.equal(dadosOp.resumo.saldo, undefined)
    assert.equal(dadosOp.resumo.pendente, undefined)
    assert.equal(dadosOp.resumo.totalFinanceiro, undefined)
    assert.equal(dadosOp.cirurgias.length, 1)
    assert.equal(dadosOp.cirurgias[0].repasse, null)
    const jsonOp = JSON.stringify(dadosOp)
    assert.ok(!jsonOp.includes('Lançamento secreto do operador'))
    assert.ok(!jsonOp.includes('9999'))

    const gerarCirOp = await request('POST', '/relatorios/gerar', { tipo: 'cirurgias' }, operador.token)
    assert.equal(gerarCirOp.status, 200)
    assert.equal(gerarCirOp.body.data.cirurgias[0].repasse, null)

    const gerarAutOp = await request('POST', '/relatorios/gerar', { tipo: 'autorizacoes' }, operador.token)
    assert.equal(gerarAutOp.status, 200)

    // Relatório por cirurgia (PDF individual) também redige para não-admin.
    const porCirOp = await request('GET', `/relatorios/cirurgia/${cirOpId}`, undefined, operador.token)
    assert.equal(porCirOp.status, 200, JSON.stringify(porCirOp.body))
    assert.equal(porCirOp.body.data.financeiro, undefined)
    assert.equal(porCirOp.body.data.cirurgias[0].repasse, null)
    const porCirAdmin = await request('GET', `/relatorios/cirurgia/${cirurgiaId}`, undefined, admin.token)
    assert.equal(porCirAdmin.status, 200)
    assert.equal(porCirAdmin.body.data.cirurgias[0].repasse, 'HOSPITAL')

    // Salvar snapshot como não-admin: não grava financeiro nem repasse.
    const salvarOp = await request('POST', '/relatorios', { nome: 'Geral operador', tipo: 'geral' }, operador.token)
    assert.equal(salvarOp.status, 201, JSON.stringify(salvarOp.body))
    assert.equal(salvarOp.body.data.dados.financeiro, undefined)
    assert.equal(salvarOp.body.data.dados.resumo.receitas, undefined)
    assert.equal(salvarOp.body.data.dados.cirurgias[0].repasse, null)
    const relOpId = salvarOp.body.data.id as string
    const salvarFinOp = await request('POST', '/relatorios', { nome: 'Fin operador', tipo: 'financeiro' }, operador.token)
    assert.equal(salvarFinOp.status, 403)

    // Snapshot legado com dados financeiros no tenant do operador é redigido na leitura.
    const legadoId = randomUUID()
    await tb_relatorios.create({
      id: legadoId,
      userId: operador.user.id,
      nome: 'Legado com financeiro',
      tipo: 'geral',
      filtros: {},
      resumo: { totalCirurgias: 1, totalOpme: 0, receitas: 9999, despesas: 1, saldo: 9998, pendente: 0 },
      dados: {
        tipo: 'geral',
        titulo: 'Legado',
        resumo: { totalCirurgias: 1, totalOpme: 0, totalFinanceiro: 1, receitas: 9999, despesas: 1, saldo: 9998, pendente: 0, totalAutorizacoes: 0, autorizacoesPendentes: 0, autorizacoesAprovadas: 0, autorizacoesNegadas: 0, porSolicitacao: {}, porCobranca: {} },
        financeiro: [{ descricao: 'Segredo legado', valor: 9999, tipo: 'receita' }],
        cirurgias: [{ numero: 1, procedimento: 'X', repasse: 'COOPER' }],
      },
    })
    const getLegado = await request('GET', `/relatorios/${legadoId}`, undefined, operador.token)
    assert.equal(getLegado.status, 200, JSON.stringify(getLegado.body))
    assert.equal(getLegado.body.data.dados.financeiro, undefined)
    assert.equal(getLegado.body.data.dados.resumo.receitas, undefined)
    assert.equal(getLegado.body.data.dados.cirurgias[0].repasse, null)
    assert.equal(getLegado.body.data.resumo.receitas, undefined)
    assert.ok(!JSON.stringify(getLegado.body.data).includes('Segredo legado'))

    const legadoFinId = randomUUID()
    await tb_relatorios.create({
      id: legadoFinId,
      userId: operador.user.id,
      nome: 'Financeiro legado',
      tipo: 'financeiro',
      filtros: {},
      resumo: {},
      dados: { tipo: 'financeiro', financeiro: [], resumo: {} },
    })
    assert.equal((await request('GET', `/relatorios/${legadoFinId}`, undefined, operador.token)).status, 403)

    const listRelOp = await request('GET', '/relatorios', undefined, operador.token)
    assert.equal(listRelOp.status, 200)
    const listItemOp = (listRelOp.body.data as Array<Record<string, any>>).find((r) => r.id === relOpId)
    assert.equal(listItemOp?.resumo.receitas, undefined)
    assert.ok(
      !(listRelOp.body.data as Array<Record<string, any>>).some((r) => r.id === legadoFinId),
      'Relatório financeiro legado não deve aparecer na listagem de não-admin',
    )

    const opcoesAdmin = await request('GET', '/relatorios/opcoes', undefined, admin.token)
    assert.ok((opcoesAdmin.body.data.tipos as string[]).includes('financeiro'))
    const opcoesOp = await request('GET', '/relatorios/opcoes', undefined, operador.token)
    assert.ok(!(opcoesOp.body.data.tipos as string[]).includes('financeiro'))
    console.log('   OK: financeiro/repasse restritos e redigidos em geração, snapshot, leitura, PDF individual e opções.')

    // ------------------------------------------------------------------
    console.log('7) Anexos vinculados à cirurgia (cirurgiaId) e exclusão de cirurgia com OPME...')
    const arquivoId = randomBytes(8).toString('hex').slice(0, 16)
    await tb_arquivos.create({
      id: arquivoId,
      userId: operador.user.id,
      ambiente: 'DEV',
      medicoId: medicoOperador.id,
      pacienteId: pacienteOperador.id,
      cirurgiaId: cirOpId,
      tipo: 'GUIA DE AUTORIZAÇÃO',
      nomeOriginal: 'guia.pdf',
      extensao: 'pdf',
      contentType: 'application/pdf',
      tamanho: 10,
      data: new Date('2026-12-30'),
      path: `teste/${arquivoId}.pdf`,
      cdnUrl: 'https://example.com/guia.pdf',
      directUrl: 'https://example.com/guia.pdf',
    })
    const docsCir = await request('GET', `/arquivos${qs({ cirurgiaId: cirOpId, ambiente: '*' })}`, undefined, operador.token)
    assert.equal(docsCir.status, 200, JSON.stringify(docsCir.body))
    assert.equal((docsCir.body.data as Array<Record<string, any>>).length, 1)
    assert.equal((docsCir.body.data as Array<Record<string, any>>)[0].cirurgiaId, cirOpId)
    const docsOutra = await request('GET', `/arquivos${qs({ cirurgiaId: 'outra-cirurgia', ambiente: '*' })}`, undefined, operador.token)
    assert.equal((docsOutra.body.data as unknown[]).length, 0)
    const docsAdmin = await request('GET', `/arquivos${qs({ cirurgiaId: cirOpId, ambiente: '*' })}`, undefined, admin.token)
    assert.equal((docsAdmin.body.data as unknown[]).length, 0, 'Arquivos são isolados por usuário')
    assert.equal((await request('DELETE', `/arquivos/${arquivoId}`, undefined, assistente.token)).status, 403, 'assistent não exclui anexo')

    const uploadCirInvalida = await request(
      'POST',
      '/arquivos',
      {
        nomeOriginal: 'teste.pdf',
        contentType: 'application/pdf',
        base64: Buffer.from('hello').toString('base64'),
        tipo: 'GUIA DE AUTORIZAÇÃO',
        medicoId: medicoOperador.id,
        pacienteId: pacienteOperador.id,
        cirurgiaId: 'cirurgia-que-nao-existe',
      },
      operador.token,
    )
    assert.equal(uploadCirInvalida.status, 400, JSON.stringify(uploadCirInvalida.body))
    assert.match(String(uploadCirInvalida.body.message), /Cirurgia não encontrada/)

    // Upload real na Bunny vinculado à cirurgia (se configurada) e exclusão limpando o objeto.
    const uploadReal = await request(
      'POST',
      '/arquivos',
      {
        nomeOriginal: 'guia-real.pdf',
        contentType: 'application/pdf',
        base64: Buffer.from('%PDF-1.4 teste lote30').toString('base64'),
        tipo: 'GUIA DE AUTORIZAÇÃO',
        medicoId: medicoOperador.id,
        pacienteId: pacienteOperador.id,
        cirurgiaId: cirOpId,
      },
      operador.token,
    )
    assert.equal(uploadReal.status, 201, JSON.stringify(uploadReal.body))
    const uploadRealId = uploadReal.body.data.id as string
    const docsAposUpload = await request('GET', `/arquivos${qs({ cirurgiaId: cirOpId, ambiente: '*' })}`, undefined, operador.token)
    assert.ok(
      (docsAposUpload.body.data as Array<Record<string, any>>).some((d) => d.id === uploadRealId && d.cirurgiaId === cirOpId),
      'Upload real deve aparecer na listagem da cirurgia',
    )
    // Lote 31/12: exclusão de registros é exclusiva do administrador.
    const delReal = await request('DELETE', `/arquivos/${uploadRealId}`, undefined, operador.token)
    assert.equal(delReal.status, 403, JSON.stringify(delReal.body))
    await tb_arquivos.deleteOne({ id: uploadRealId, userId: operador.user.id })
    await tb_arquivos_conteudo.deleteMany({ arquivoId: uploadRealId, userId: operador.user.id })

    // OPME: não deixa "Possui OPME = Não" com itens vinculados; com lista vazia, remove.
    const opmeDirect = await request(
      'POST',
      '/opme',
      { cirurgiaId: cirOpId, item: 'Material avulso', descricao: 'Desc', quantidade: 1, fornecedor: 'F' },
      operador.token,
    )
    assert.equal(opmeDirect.status, 201, JSON.stringify(opmeDirect.body))
    const cirComOpme = await request('GET', `/cirurgias/${cirOpId}`, undefined, operador.token)
    assert.equal(cirComOpme.body.data.temOpme, true, 'Vincular item OPME deve marcar Possui OPME = Sim')
    const desligaSemLista = await request('PUT', `/cirurgias/${cirOpId}`, { temOpme: false }, operador.token)
    assert.equal(desligaSemLista.status, 400, JSON.stringify(desligaSemLista.body))
    assert.match(String(desligaSemLista.body.message), /OPME/i)
    const desligaNull = await request('PUT', `/cirurgias/${cirOpId}`, { temOpme: false, opme: null }, operador.token)
    assert.equal(desligaNull.status, 400, JSON.stringify(desligaNull.body))
    const desligaString = await request('PUT', `/cirurgias/${cirOpId}`, { temOpme: false, opme: 'x' }, operador.token)
    assert.equal(desligaString.status, 400, JSON.stringify(desligaString.body))
    const desligaComItens = await request(
      'PUT',
      `/cirurgias/${cirOpId}`,
      { temOpme: false, opme: [{ item: 'Nao pode', quantidade: 1 }] },
      operador.token,
    )
    assert.equal(desligaComItens.status, 400, JSON.stringify(desligaComItens.body))
    const desligaComLista = await request(
      'PUT',
      `/cirurgias/${cirOpId}`,
      { temOpme: false, opme: [] },
      operador.token,
    )
    assert.equal(desligaComLista.status, 200, JSON.stringify(desligaComLista.body))
    const opmeZerado = await request('GET', `/opme${qs({ cirurgiaId: cirOpId })}`, undefined, operador.token)
    assert.equal((opmeZerado.body.data as unknown[]).length, 0)

    // OPME da cirurgia do operador é removida junto com a cirurgia.
    const opmeAntesDel = await request(
      'POST',
      '/opme',
      { cirurgiaId: cirOpId, item: 'Material avulso 2', descricao: 'Desc', quantidade: 1, fornecedor: 'F' },
      operador.token,
    )
    assert.equal(opmeAntesDel.status, 201, JSON.stringify(opmeAntesDel.body))
    // Lote 31/12: exclusão de cirurgia é exclusiva do administrador do tenant.
    const delCirOp = await request('DELETE', `/cirurgias/${cirOpId}`, undefined, operador.token)
    assert.equal(delCirOp.status, 403, JSON.stringify(delCirOp.body))
    await tb_opme.deleteMany({ userId: operador.user.id, cirurgiaId: cirOpId })
    await tb_cirurgias.deleteOne({ id: cirOpId, userId: operador.user.id })
    const opmeDepois = await request('GET', `/opme${qs({ cirurgiaId: cirOpId })}`, undefined, operador.token)
    assert.equal((opmeDepois.body.data as unknown[]).length, 0)

    // Admin consegue excluir médico/paciente sem vínculos.
    const delMedAdmin = await request('DELETE', `/medicos/${medicoAdmin.id}`, undefined, admin.token)
    assert.equal(delMedAdmin.status, 409, 'Médico com cirurgia vinculada não pode ser excluído')
    const limparCirAdmin = await request('DELETE', `/cirurgias/${cirurgiaId}`, undefined, admin.token)
    assert.equal(limparCirAdmin.status, 200, JSON.stringify(limparCirAdmin.body))
    assert.equal((await request('DELETE', `/medicos/${medicoAdmin.id}`, undefined, admin.token)).status, 200)
    assert.equal((await request('DELETE', `/pacientes/${pacienteAdmin.id}`, undefined, admin.token)).status, 200)
    console.log('   OK: anexos filtrados por cirurgia, vínculo validado, OPME removida com a cirurgia e exclusão admin funciona.')

    console.log('\n✅ TODOS OS TESTES DO LOTE 30/12 PASSARAM.')
  } finally {
    try {
      for (const userId of userIds) {
        await Promise.all([
          tb_arquivos.deleteMany({ userId }),
          tb_arquivos_conteudo.deleteMany({ userId }),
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
  console.error('\n❌ TESTE DO LOTE 30/12 FALHOU:', error)
  process.exit(1)
})
