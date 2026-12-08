'use strict';
// Modelos dos e-mails automáticos da plataforma, editáveis no painel /admin → E-mails.
// Cada modelo tem assunto, texto (parágrafos separados por linha em branco) e, opcionalmente, um botão com link.
// Variáveis entre chaves duplas: {{nome}}, {{clinica}}… — só as listadas em cada modelo são aceitas.
const { sql, currentSql } = require('./core');
const EN = require('./emailTemplatesEn');

const DEFAULTS = {
  confirmar_email: {
    group: 'Conta e acesso', name: 'Confirmação de e-mail (cadastro)', when: 'Enviado quando alguém cria uma conta.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', validade: 'Validade do link (ex.: 48 horas)' }, link: true,
    subject: 'Confirme seu e-mail — Fision',
    body: 'Olá, {{nome}}!\n\nSua conta na Fision ({{clinica}}) foi criada. Falta só confirmar que este e-mail é seu.\n\nO link vale por {{validade}}. Se você não reconhece este cadastro, ignore esta mensagem.',
    button: 'Confirmar meu e-mail',
  },
  convite_usuario: {
    group: 'Conta e acesso', name: 'Novo usuário cadastrado pela clínica', when: 'Enviado quando o administrador da clínica cadastra um usuário ou muda o e-mail dele.',
    vars: { nome: 'Nome do usuário', clinica: 'Nome da clínica', convidado_por: 'Quem fez o cadastro', validade: 'Validade do link' }, link: true,
    subject: 'Você foi cadastrado na Fision — {{clinica}}',
    body: 'Olá, {{nome}}!\n\n{{convidado_por}} cadastrou você na Fision da clínica {{clinica}}. Confirme seu e-mail para começar.\n\nO link vale por {{validade}}. Se você não reconhece este cadastro, ignore esta mensagem.',
    button: 'Confirmar meu e-mail',
  },
  esqueci_senha: {
    group: 'Conta e acesso', name: 'Esqueci minha senha', when: 'Enviado quando alguém pede uma nova senha na tela de login.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', validade: 'Validade do link (ex.: 1 hora)' }, link: true,
    subject: 'Criar nova senha — Fision',
    body: 'Olá, {{nome}}!\n\nRecebemos um pedido para criar uma nova senha da sua conta na Fision ({{clinica}}).\n\nO link vale por {{validade}} e só pode ser usado uma vez. Se não foi você, ignore este e-mail: sua senha atual continua valendo.',
    button: 'Criar nova senha',
  },
  senha_alterada: {
    group: 'Conta e acesso', name: 'Senha alterada', when: 'Enviado logo depois que a senha é trocada pelo link de "Esqueci minha senha".',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica' }, link: true,
    subject: 'Sua senha foi alterada — Fision',
    body: 'Olá, {{nome}}!\n\nA senha da sua conta na Fision foi alterada agora. Por segurança, todas as sessões abertas foram encerradas.\n\nSe não foi você, fale imediatamente com o administrador da sua clínica.',
    button: 'Entrar na Fision',
  },
  teste: {
    group: 'Conta e acesso', name: 'E-mail de teste', when: 'Enviado pelo botão "Enviar e-mail de teste" do painel.',
    vars: { servico: 'Serviço usado (SMTP ou Resend)', admin: 'Administrador que enviou' }, link: false,
    subject: 'Teste de e-mail — Fision',
    body: 'Olá!\n\nEste é um e-mail de teste enviado pelo painel da plataforma Fision.\n\nServiço: {{servico}}\nEnviado por: {{admin}}\n\nSe você recebeu esta mensagem, o envio de e-mails está funcionando.',
    button: '',
  },
  admin_esqueci_senha: {
    group: 'Administradores da plataforma', name: 'Admin: esqueci minha senha', when: 'Enviado quando um administrador do /admin pede uma nova senha.',
    vars: { nome: 'Nome do administrador', validade: 'Validade do link (ex.: 1 hora)' }, link: true,
    subject: 'Nova senha do painel administrativo — Fision',
    body: 'Olá, {{nome}}!\n\nRecebemos um pedido para criar uma nova senha da sua conta de administrador da plataforma Fision.\n\nO link vale por {{validade}} e só pode ser usado uma vez. A verificação em duas etapas continua valendo. Se não foi você, ignore este e-mail e avise os outros administradores.',
    button: 'Criar nova senha',
  },
  admin_senha_alterada: {
    group: 'Administradores da plataforma', name: 'Admin: senha alterada', when: 'Enviado logo depois que a senha de um administrador é trocada pelo link.',
    vars: { nome: 'Nome do administrador' }, link: true,
    subject: 'Sua senha do painel administrativo foi alterada',
    body: 'Olá, {{nome}}!\n\nA senha da sua conta de administrador da plataforma Fision foi alterada agora. Todas as sessões abertas foram encerradas.\n\nSe não foi você, avise imediatamente os outros administradores.',
    button: 'Entrar no painel',
  },
  agendamento_novo_pedido: {
    group: 'Agendamento online', optional: true, name: 'Novo pedido de agendamento (para a clínica)',
    when: 'Enviado aos administradores e ao profissional quando um paciente pede um horário pela página de agendamento.',
    vars: { nome: 'Nome de quem recebe', clinica: 'Nome da clínica', paciente: 'Nome do paciente', telefone: 'Telefone do paciente', data: 'Data', hora: 'Hora', profissional: 'Profissional' }, link: true,
    subject: 'Novo pedido de agendamento: {{paciente}} em {{data}} às {{hora}}',
    body: 'Olá, {{nome}}!\n\n{{paciente}} pediu um horário pela página de agendamento online:\n{{data}} às {{hora}} com {{profissional}}.\nTelefone: {{telefone}}\n\nAbra a Agenda para aceitar ou recusar o pedido.',
    button: 'Ver pedidos na agenda',
  },
  agendamento_recebido: {
    group: 'Agendamento online', optional: true, name: 'Pedido recebido (para o paciente)',
    when: 'Enviado ao paciente logo depois do pedido, quando a clínica confirma cada horário.',
    vars: { nome: 'Nome do paciente', clinica: 'Nome da clínica', data: 'Data', hora: 'Hora', profissional: 'Profissional' }, link: false,
    subject: 'Recebemos seu pedido de horário — {{clinica}}',
    body: 'Olá, {{nome}}!\n\nRecebemos seu pedido de atendimento na {{clinica}} para {{data}} às {{hora}} com {{profissional}}.\n\nA clínica vai confirmar o horário e você receberá outro e-mail.',
    button: '',
  },
  agendamento_confirmado: {
    group: 'Agendamento online', optional: true, name: 'Horário confirmado (para o paciente)',
    when: 'Enviado ao paciente quando o horário é confirmado (na hora, ou quando a clínica aceita o pedido).',
    vars: { nome: 'Nome do paciente', clinica: 'Nome da clínica', data: 'Data', hora: 'Hora', profissional: 'Profissional', endereco: 'Endereço da clínica', telefone_clinica: 'Telefone da clínica' }, link: false,
    subject: 'Horário confirmado: {{data}} às {{hora}} — {{clinica}}',
    body: 'Olá, {{nome}}!\n\nSeu atendimento na {{clinica}} está confirmado para {{data}} às {{hora}} com {{profissional}}.\n\nEndereço: {{endereco}}\nTelefone: {{telefone_clinica}}\n\nSe não puder comparecer, avise a clínica com antecedência.',
    button: '',
  },
  agendamento_recusado: {
    group: 'Agendamento online', optional: true, name: 'Pedido não confirmado (para o paciente)',
    when: 'Enviado ao paciente quando a clínica recusa o pedido.',
    vars: { nome: 'Nome do paciente', clinica: 'Nome da clínica', data: 'Data', hora: 'Hora', motivo: 'Motivo informado pela clínica' }, link: true,
    subject: 'Não foi possível confirmar seu horário — {{clinica}}',
    body: 'Olá, {{nome}}!\n\nInfelizmente a {{clinica}} não pôde confirmar o horário de {{data}} às {{hora}}.\nMotivo: {{motivo}}\n\nVocê pode escolher outro horário pelo link abaixo.',
    button: 'Escolher outro horário',
  },
  assinatura_solicitada: {
    group: 'Assinatura digital', optional: true, name: 'Pedido de assinatura (para o paciente)',
    when: 'Enviado ao paciente quando a clínica gera um link de assinatura e escolhe "enviar por e-mail".',
    vars: { nome: 'Nome do paciente', clinica: 'Nome da clínica', documento: 'Nome do documento', validade: 'Validade do link' }, link: true,
    subject: 'Documento para assinar — {{clinica}}',
    body: 'Olá, {{nome}}!\n\nA {{clinica}} enviou o documento "{{documento}}" para você ler e assinar pelo celular.\n\nO link vale por {{validade}}. Se tiver dúvidas, fale com a clínica antes de assinar.',
    button: 'Ler e assinar',
  },
  assinatura_concluida: {
    group: 'Assinatura digital', optional: true, name: 'Documento assinado (para a clínica)',
    when: 'Enviado ao profissional que pediu a assinatura assim que o paciente assina.',
    vars: { nome: 'Nome do profissional', paciente: 'Nome do paciente', documento: 'Nome do documento', data: 'Data e hora da assinatura' }, link: true,
    subject: '{{paciente}} assinou: {{documento}}',
    body: 'Olá, {{nome}}!\n\n{{paciente}} assinou o documento "{{documento}}" em {{data}}.\n\nO comprovante com a assinatura e os dados de verificação está na ficha do paciente, aba LGPD.',
    button: 'Ver na ficha do paciente',
  },
  portal_link: {
    group: 'Portal do paciente', optional: true, name: 'Link do portal (para o paciente)',
    when: 'Enviado ao paciente quando a clínica gera o link do portal e escolhe "enviar por e-mail".',
    vars: { nome: 'Primeiro nome do paciente', clinica: 'Nome da clínica', validade: 'Validade do link' }, link: true,
    subject: 'Seu acompanhamento na {{clinica}}',
    body: 'Olá, {{nome}}!\n\nA {{clinica}} criou um link pessoal para você acompanhar pelo celular: suas próximas consultas (com confirmação de presença), seus exercícios, pagamentos, documentos para assinar e um diário para registrar como está sua dor.\n\nO link vale por {{validade}}. Ele é pessoal: não compartilhe com outras pessoas.',
    button: 'Abrir meu acompanhamento',
  },
  portal_criar_senha: {
    group: 'Portal do paciente', name: 'Criar ou trocar a senha do portal (para o paciente)',
    when: 'Enviado quando o paciente se cadastra pelo link da clínica, quando a clínica o convida (ou o cadastra com o convite automático ligado) e quando ele pede "Esqueci minha senha".',
    vars: { nome: 'Primeiro nome do paciente', clinica: 'Nome da clínica', validade: 'Validade do link', acao: '"criar a sua senha" ou "trocar a sua senha"' }, link: true,
    subject: 'Seu acesso ao portal da {{clinica}}',
    body: 'Olá, {{nome}}!\n\nUse o botão abaixo para {{acao}} no portal do paciente da {{clinica}}. Lá você acompanha suas consultas (e confirma presença), seus exercícios, pagamentos e documentos.\n\nO link vale por {{validade}} e só pode ser usado uma vez. Se você não pediu este acesso, ignore este e-mail.',
    button: 'Criar minha senha',
  },
  portal_novo_cadastro: {
    group: 'Portal do paciente', optional: true, name: 'Novo cadastro pelo link (para a clínica)',
    when: 'Enviado aos administradores da clínica quando um paciente novo se cadastra pelo link de cadastro.',
    vars: { nome: 'Nome de quem recebe o aviso', paciente: 'Nome do paciente', telefone: 'Telefone informado' }, link: true,
    subject: 'Novo paciente cadastrado pelo link: {{paciente}}',
    body: 'Olá, {{nome}}!\n\n{{paciente}} ({{telefone}}) acabou de se cadastrar pelo link de cadastro da clínica e aceitou o termo de consentimento. O cadastro já está na lista de pacientes, na situação "Avaliação".',
    button: 'Abrir o cadastro',
  },
  pagamento_link: {
    group: 'Pagamentos pelo app', optional: true, name: 'Link de pagamento (para o paciente)',
    when: 'Enviado ao paciente quando a clínica manda o link de pagamento (Pix) por e-mail.',
    vars: { nome: 'Nome do paciente', clinica: 'Nome da clínica', descricao: 'Descrição da cobrança', valor: 'Valor (ex.: R$ 150,00)', validade: 'Validade do link' }, link: true,
    subject: 'Pagamento — {{clinica}}',
    body: 'Olá, {{nome}}!\n\nSegue o link para pagar "{{descricao}}", no valor de {{valor}}, com Pix.\n\nO link vale {{validade}}. Assim que o pagamento for aprovado, a clínica recebe a confirmação automaticamente.',
    button: 'Pagar agora',
  },
  pagamento_recebido: {
    group: 'Pagamentos pelo app', optional: true, name: 'Pagamento recebido (para a clínica)',
    when: 'Enviado a quem gerou a cobrança (ou aos administradores da clínica) quando o paciente paga pelo link.',
    vars: { nome: 'Nome de quem recebe o aviso', paciente: 'Nome do paciente', descricao: 'Descrição da cobrança', valor: 'Valor pago', forma: 'Forma de pagamento' }, link: true,
    subject: 'Pagamento recebido: {{paciente}} — {{valor}}',
    body: 'Olá, {{nome}}!\n\n{{paciente}} pagou {{valor}} por {{forma}} referente a "{{descricao}}".\n\nO lançamento já está como pago no Financeiro, com o recibo.',
    button: 'Abrir o Financeiro',
  },
  boas_vindas: {
    group: 'Ciclo do cliente', optional: true, name: 'Boas-vindas com primeiros passos',
    when: 'Enviado uma vez, cerca de 1 hora depois do cadastro da clínica.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', dias: 'Dias de teste grátis restantes', data_fim: 'Data em que o teste termina' }, link: true,
    subject: 'Boas-vindas à Fision, {{nome}}!',
    body: 'Olá, {{nome}}!\n\nQue bom ter a {{clinica}} na Fision. Você tem {{dias}} dias de teste grátis, até {{data_fim}}.\n\nPara começar com o pé direito:\n1. Cadastre seu primeiro paciente.\n2. Registre a anamnese e a avaliação.\n3. Monte um programa de exercícios e gere a folha para o paciente levar para casa.\n4. Organize a agenda da semana.\n\nNovidade: agora você fala com a gente direto pela Fision. Clique em "Suporte", no canto da tela, para tirar dúvidas ou pedir ajuda com a implantação: configuramos tudo junto com você.',
    button: 'Abrir a Fision',
  },
  trial_3_dias: {
    group: 'Ciclo do cliente', optional: true, name: 'Teste grátis: faltam 3 dias',
    when: 'Enviado 3 dias antes do fim do teste grátis, se a clínica ainda não assinou.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', dias: 'Dias restantes', data_fim: 'Data em que o teste termina' }, link: true,
    subject: 'Seu teste grátis termina em {{dias}} dias',
    body: 'Olá, {{nome}}!\n\nO teste grátis da {{clinica}} na Fision termina em {{dias}} dias, no dia {{data_fim}}.\n\nPara continuar registrando atendimentos sem interrupção, assine agora. Seus pacientes, prontuários e agenda continuam exatamente onde estão.',
    button: 'Assinar a Fision',
  },
  trial_ultimo_dia: {
    group: 'Ciclo do cliente', optional: true, name: 'Teste grátis: último dia',
    when: 'Enviado no último dia do teste grátis, se a clínica ainda não assinou.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', data_fim: 'Data em que o teste termina' }, link: true,
    subject: 'Último dia do seu teste grátis',
    body: 'Olá, {{nome}}!\n\nHoje é o último dia do teste grátis da {{clinica}} ({{data_fim}}).\n\nAssine para continuar usando a Fision sem interrupção. Leva menos de 2 minutos.',
    button: 'Assinar agora',
  },
  trial_terminou: {
    group: 'Ciclo do cliente', optional: true, name: 'Teste grátis terminou',
    when: 'Enviado quando o teste grátis termina sem assinatura.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', data_fim: 'Data em que o teste terminou' }, link: true,
    subject: 'Seu teste grátis terminou — seus dados estão guardados',
    body: 'Olá, {{nome}}!\n\nO teste grátis da {{clinica}} terminou em {{data_fim}}.\n\nSeus dados continuam guardados e disponíveis para consulta e exportação. Para voltar a registrar atendimentos, é só assinar.',
    button: 'Assinar a Fision',
  },
  assinatura_confirmada: {
    group: 'Ciclo do cliente', optional: true, name: 'Assinatura confirmada',
    when: 'Enviado quando o primeiro pagamento da assinatura é aprovado.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', proxima_cobranca: 'Data da próxima cobrança' }, link: true,
    subject: 'Assinatura confirmada — obrigado!',
    body: 'Olá, {{nome}}!\n\nA assinatura da {{clinica}} na Fision está ativa. Obrigado pela confiança!\n\nPróxima cobrança: {{proxima_cobranca}}. Você pode acompanhar e gerenciar a assinatura em Configurações → Assinatura.',
    button: 'Abrir a Fision',
  },
  pagamento_recusado: {
    group: 'Ciclo do cliente', optional: true, name: 'Pagamento recusado',
    when: 'Enviado quando a cobrança da assinatura não é aprovada.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica' }, link: true,
    subject: 'Não conseguimos cobrar a assinatura da {{clinica}}',
    body: 'Olá, {{nome}}!\n\nA cobrança da assinatura da {{clinica}} na Fision não foi aprovada. Vamos tentar de novo nos próximos dias, mas para não correr o risco de perder o acesso, confira ou troque a forma de pagamento.\n\nSe já resolveu, pode ignorar esta mensagem.',
    button: 'Atualizar forma de pagamento',
  },
  jornada_primeiro_paciente: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Ativação: cadastrar o primeiro paciente","when":"1 dia depois do cadastro, se a clínica ainda não cadastrou nenhum paciente.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"{{nome}}, que tal cadastrar seu primeiro paciente?","body":"Olá, {{nome}}!\n\nVimos que a {{clinica}} ainda não tem pacientes na Fision. O cadastro leva menos de 1 minuto: nome, telefone e pronto. O resto você completa com calma.\n\nCom o paciente cadastrado, você já consegue registrar a anamnese, a avaliação e marcar os atendimentos.\n\nTem muitos pacientes para cadastrar? Fale com a gente pelo \"Suporte\": podemos fazer a implantação junto com você.","button":"Cadastrar meu primeiro paciente"},
  jornada_agenda: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Ativação: montar a agenda","when":"2 dias depois do cadastro, se a clínica ainda não marcou nenhum atendimento.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"Sua agenda organizada (e com lembrete no WhatsApp)","body":"Olá, {{nome}}!\n\nA agenda da {{clinica}} ainda está vazia. Que tal marcar os atendimentos da semana?\n\nCom a agenda na Fision você vê o dia de um jeito claro, registra faltas e pode mandar lembrete automático pelo WhatsApp, o que ajuda a reduzir as faltas.\n\nPrecisa de ajuda? Clique em \"Suporte\", no canto da tela da Fision, e fale com a gente. Tiramos dúvidas e, se você quiser, fazemos a implantação junto com você.","button":"Abrir a agenda"},
  jornada_evolucao: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Ativação: primeira evolução ou avaliação","when":"3 dias depois do cadastro, se a clínica ainda não registrou anamnese, avaliação ou evolução.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"Sua primeira evolução em menos de 2 minutos","body":"Olá, {{nome}}!\n\nO prontuário é o coração da Fision: anamnese, avaliação e evoluções ficam guardadas com segurança, com histórico de alterações e prontas para imprimir.\n\nAbra um paciente e registre a primeira evolução do dia. Você vai ver como fica mais rápido do que no papel.\n\nPrecisa de ajuda? Clique em \"Suporte\", no canto da tela da Fision, e fale com a gente. Tiramos dúvidas e, se você quiser, fazemos a implantação junto com você.","button":"Registrar uma evolução"},
  jornada_parabens: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Ativação: parabéns e próximos recursos","when":"4 dias depois do cadastro, para quem já cadastrou paciente, marcou atendimento e registrou prontuário.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"Você está indo muito bem, {{nome}}!","body":"Olá, {{nome}}!\n\nA {{clinica}} já tem pacientes, agenda e prontuário na Fision. Parabéns!\n\nTrês recursos que costumam fazer diferença a partir daqui:\n• Portal do paciente: o paciente vê os exercícios e documentos dele pelo celular.\n• Cobranças com Pix e cartão: o pagamento cai direto no Financeiro, com recibo.\n• Agendamento online: um link para o paciente pedir horário sozinho.\n\nPrecisa de ajuda? Clique em \"Suporte\", no canto da tela da Fision, e fale com a gente. Tiramos dúvidas e, se você quiser, fazemos a implantação junto com você.","button":"Continuar na Fision"},
  jornada_opiniao: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Como está sendo? (durante o teste)","when":"5 dias depois do cadastro, durante o teste grátis. As respostas aparecem em /admin → Suporte.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"{{nome}}, como está sendo a Fision até agora?","body":"Olá, {{nome}}!\n\nQueremos saber, com sinceridade: como está sendo usar a Fision na {{clinica}}?\n\nÉ só um clique numa das opções abaixo. Se algo não estiver bom, a gente quer saber para ajudar.","button":"Responder","choices":[["😀 Estou gostando","bom"],["😐 Mais ou menos","medio"],["😕 Não estou gostando","ruim"]],"choicePath":"opiniao?tipo=teste&nota="},
  jornada_cupom_opiniao: {"group": "Jornada do cliente", "optional": true, "link": true, "name": "Opinião com desconto (6º dia do teste)", "when": "No 6º dia do teste grátis, enquanto o cupom da opinião estiver ativo em /admin → Cupons. Quem responder a pesquisa ganha o cupom na assinatura.", "vars": {"nome": "Nome da pessoa", "clinica": "Nome da clínica", "desconto": "Desconto do cupom (ex.: 50% de desconto na primeira mensalidade)"}, "subject": "{{nome}}, ganhe {{desconto}} dando sua opinião", "body": "Olá, {{nome}}!\n\nA {{clinica}} está no 6º dia de teste da Fision, e a sua opinião vale muito para nós.\n\nConte em 2 minutos o que você está achando do sistema e o que podemos melhorar. Como agradecimento, você ganha {{desconto}} ao assinar.\n\nO desconto entra sozinho na sua assinatura assim que você responder.", "button": "Dar minha opinião e ganhar o desconto"},
  jornada_inativo: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Assinante sem entrar há 7 dias","when":"Quando ninguém da clínica assinante entra na Fision há 7 dias (uma vez por período sem acesso).","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica","dias":"Dias sem entrar"},"subject":"Sentimos sua falta na Fision","body":"Olá, {{nome}}!\n\nFaz {{dias}} dias que ninguém da {{clinica}} entra na Fision. Está tudo bem por aí?\n\nSe alguma coisa está atrapalhando o uso no dia a dia, conte para a gente. Precisa de ajuda? Clique em \"Suporte\", no canto da tela da Fision, e fale com a gente. Tiramos dúvidas e, se você quiser, fazemos a implantação junto com você.","button":"Abrir a Fision"},
  jornada_nps: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Nota de 0 a 10 (assinantes)","when":"30 dias depois do primeiro pagamento da assinatura. As respostas aparecem em /admin → Suporte.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"De 0 a 10, quanto você indicaria a Fision?","body":"Olá, {{nome}}!\n\nA {{clinica}} completou um mês com a Fision. Obrigado pela confiança!\n\nDe 0 a 10, quanto você indicaria a Fision para um colega fisioterapeuta? É só clicar na nota.","button":"Responder","choices":[["0","0"],["1","1"],["2","2"],["3","3"],["4","4"],["5","5"],["6","6"],["7","7"],["8","8"],["9","9"],["10","10"]],"choicePath":"opiniao?tipo=nps&nota="},
  jornada_resumo_mensal: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Resumo do mês (assinantes)","when":"Nos primeiros dias de cada mês, para clínicas assinantes que tiveram movimento no mês anterior.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica","mes":"Mês do resumo","atendimentos":"Atendimentos realizados","pacientes_novos":"Pacientes novos","evolucoes":"Evoluções registradas","recebido":"Valor recebido"},"subject":"Seu mês na Fision: {{mes}}","body":"Olá, {{nome}}!\n\nVeja como foi {{mes}} na {{clinica}}:\n\n• Atendimentos realizados: {{atendimentos}}\n• Pacientes novos: {{pacientes_novos}}\n• Evoluções registradas: {{evolucoes}}\n• Valor recebido: {{recebido}}\n\nO relatório completo está em Relatórios, dentro da Fision.","button":"Ver meus relatórios"},
  jornada_recuperar_1: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Não assinou: seus dados continuam aqui","when":"3 dias depois do fim do teste grátis, se a clínica não assinou.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"Seus dados na Fision continuam guardados","body":"Olá, {{nome}}!\n\nO teste grátis da {{clinica}} terminou, mas tudo o que você cadastrou continua guardado: pacientes, prontuários e agenda.\n\nPara voltar a registrar atendimentos, é só assinar. Leva menos de 2 minutos.\n\nFicou alguma dúvida antes de decidir? Clique em \"Suporte\" dentro da Fision e fale com a gente.","button":"Assinar a Fision"},
  jornada_recuperar_2: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Não assinou: o que faltou?","when":"10 dias depois do fim do teste grátis, se a clínica não assinou. As respostas aparecem em /admin → Suporte.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"{{nome}}, o que faltou para a Fision servir para você?","body":"Olá, {{nome}}!\n\nVimos que a {{clinica}} não seguiu com a Fision depois do teste. Pode nos contar o motivo? É só um clique, e ajuda muito a gente a melhorar.","button":"Responder","choices":[["Preço","preco"],["Faltou alguma função","funcao"],["Não tive tempo de testar","tempo"],["Uso outro sistema","outro_sistema"],["Outro motivo","outro"]],"choicePath":"opiniao?tipo=perdido&nota="},
  jornada_recuperar_3: {"group":"Jornada do cliente","optional":true,"link":true,"name":"Não assinou: último contato","when":"30 dias depois do fim do teste grátis, se a clínica não assinou.","vars":{"nome":"Nome da pessoa","clinica":"Nome da clínica"},"subject":"Ainda dá tempo de voltar, {{nome}}","body":"Olá, {{nome}}!\n\nEste é nosso último lembrete. Os dados da {{clinica}} continuam guardados na Fision, e você pode voltar a usar quando quiser, é só assinar.\n\nSe quiser ajuda para recomeçar, fale com a gente pelo \"Suporte\": fazemos a implantação junto com você.","button":"Voltar para a Fision"},
  mudanca_plano: {
    group: 'Ciclo do cliente', optional: false, name: 'Mudança de plano ou preço',
    when: 'Enviado quando a plataforma agenda a mudança do plano de um assinante (/admin → Planos), com pelo menos 30 dias de antecedência.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', plano: 'Nome do plano novo', valor: 'Valor mensal do plano novo', data: 'Data em que a mudança vale' }, link: true,
    subject: 'Sua assinatura da Fision vai mudar em {{data}}',
    body: 'Olá, {{nome}}!\n\nA partir de {{data}}, a assinatura da {{clinica}} passa para o plano {{plano}}, por {{valor}} por mês. A cobrança seguinte a essa data já vem com o valor novo.\n\nVocê pode escolher outro plano antes disso em Configurações → Assinatura e dados. Se preferir não continuar, também pode cancelar por lá, sem multa.\n\nFicou com alguma dúvida? Clique em "Suporte" dentro da Fision e fale com a gente.',
    button: 'Ver os planos',
  },
  assinatura_cancelada: {
    group: 'Ciclo do cliente', optional: true, name: 'Assinatura cancelada',
    when: 'Enviado quando a assinatura é cancelada.',
    vars: { nome: 'Nome da pessoa', clinica: 'Nome da clínica', acesso_ate: 'Até quando o acesso completo continua' }, link: true,
    subject: 'Sua assinatura foi cancelada',
    body: 'Olá, {{nome}}!\n\nA assinatura da {{clinica}} na Fision foi cancelada. O acesso completo continua até {{acesso_ate}}; depois disso os dados ficam disponíveis para consulta e exportação.\n\nSe mudar de ideia, é só assinar de novo — nada se perde.',
    button: 'Ver minha assinatura',
  },
};
// valores de exemplo para a prévia e para o envio de teste de um modelo
const SAMPLE = { nome: 'Ana Souza', clinica: 'Clínica Movimento', validade: '48 horas', convidado_por: 'Dra. Helena Prado', servico: 'SMTP', admin: 'Administrador',
  dias: '3', data_fim: '27/11/2026', proxima_cobranca: '24/12/2026', acesso_ate: '24/12/2026',
  paciente: 'João Pereira', telefone: '(11) 98888-7777', data: '02/12/2026', hora: '14:00', profissional: 'Dra. Helena Prado',
  endereco: 'Rua das Flores, 100 — Centro', telefone_clinica: '(11) 3333-4444', motivo: 'O horário não está mais disponível.',
  documento: 'Termo de consentimento — LGPD (v1.0)', mes: 'novembro de 2026', atendimentos: '48', pacientes_novos: '6', evolucoes: '41', recebido: 'R$ 6.240,00', desconto: '50% de desconto na primeira mensalidade', plano: 'Clínica', valor: 'R$ 169,90' };

const VAR_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function check(key, t) {
  const d = DEFAULTS[key];
  const subject = String(t.subject ?? '').replace(/[\r\n]+/g, ' ').trim();
  const body = String(t.body ?? '').replace(/\r\n/g, '\n').trim();
  const button = String(t.button ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!subject) throw Object.assign(new Error('O assunto não pode ficar vazio'), { status: 400 });
  if (subject.length > 200) throw Object.assign(new Error('Assunto muito longo (máx. 200 caracteres)'), { status: 400 });
  if (!body) throw Object.assign(new Error('O texto não pode ficar vazio'), { status: 400 });
  if (body.length > 5000) throw Object.assign(new Error('Texto muito longo (máx. 5.000 caracteres)'), { status: 400 });
  if (button.length > 60) throw Object.assign(new Error('Texto do botão muito longo (máx. 60 caracteres)'), { status: 400 });
  if (d.link && !button) throw Object.assign(new Error('Este e-mail precisa de um botão com o link — informe o texto do botão'), { status: 400 });
  const unknown = [...new Set([...`${subject} ${body} ${button}`.matchAll(VAR_RE)].map((m) => m[1]).filter((v) => !(v in d.vars)))];
  if (unknown.length) throw Object.assign(new Error(`Variável desconhecida neste modelo: ${unknown.map((v) => `{{${v}}}`).join(', ')}`), { status: 400 });
  return { subject, body, button: d.link ? button : '' };
}

async function load(key) {
  const d = DEFAULTS[key];
  if (!d) throw new Error(`Modelo de e-mail desconhecido: ${key}`);
  const row = (await currentSql().unsafe('SELECT * FROM saas.email_templates WHERE key=$1', [key]))[0];
  return merge(key, row);
}
// junta o texto padrão com o que foi salvo no painel (row pode não existir)
function merge(key, row) {
  const d = DEFAULTS[key];
  return { ...d, key, subject: row?.subject ?? d.subject, body: row?.body ?? d.body, button: row?.button ?? d.button,
    enabled: d.optional ? (row ? row.enabled !== false : true) : true,
    customized: !!row && (row.subject !== d.subject || row.body !== d.body || row.button !== d.button), updated_at: row?.updated_at || null, updated_by: row?.updated_by || null };
}

// Monta o e-mail final (assunto, texto puro e HTML) a partir do modelo e das variáveis
function compose(t0, vars, url, { footer = null, lang = 'pt' } = {}) {
  const en = lang === 'en';
  let t = t0;
  const fill = (s, html) => s.replace(VAR_RE, (_, v) => (html ? esc(vars[v] ?? '') : String(vars[v] ?? '')));
  const subject = fill(t.subject, false).replace(/[\r\n]+/g, ' ').trim();
  const paragraphs = t.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const text = paragraphs.map((p) => fill(p, false)).join('\n\n') + (t.choices && url ? `\n\n${t.choices.map(([l, v]) => `${l}: ${url}${encodeURIComponent(v)}`).join('\n')}` : url ? `\n\n${fill(t.button || 'Abrir', false)}: ${url}` : '')
    + (footer ? `\n\n--\n${footer.text}: ${footer.url}` : '');
  const ps = paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#0b2a24">${fill(esc(p), true).replace(/\n/g, '<br>')}</p>`).join('');
  if (t.choices && url) {
    const links = t.choices.map(([label, v]) => [label, url + encodeURIComponent(v)]);
    const many = links.length > 6; // nota de 0 a 10: botões pequenos lado a lado
    const html2 = links.map(([l, u]) => `<a href="${esc(u)}" style="background:${many ? '#E6FBF6' : '#06D6A0'};color:#022a20;text-decoration:none;padding:${many ? '10px 0' : '12px 18px'};${many ? 'width:36px;text-align:center;' : ''}border-radius:10px;font-weight:bold;display:inline-block;margin:0 6px 8px 0;border:1px solid #06D6A0">${esc(l)}</a>`).join('');
    const textLinks = links.map(([l, u]) => `${l}: ${u}`).join('\n');
    t = { ...t, __choicesHtml: `<p style="margin:22px 0 10px">${html2}</p>`, __choicesText: textLinks };
  }
  const btn = t.__choicesHtml ? t.__choicesHtml : url ? `<p style="margin:22px 0"><a href="${esc(url)}" style="background:#06D6A0;color:#022a20;text-decoration:none;padding:13px 24px;border-radius:10px;font-weight:bold;display:inline-block">${esc(fill(t.button || (en ? 'Open' : 'Abrir'), false))}</a></p>
<p style="margin:0;font-size:12px;color:#5b7c74">${en ? "If the button doesn't work, copy and paste this address into your browser:" : 'Se o botão não funcionar, copie e cole este endereço no navegador:'}<br><span style="word-break:break-all">${esc(url)}</span></p>` : '';
  const html = `<!doctype html><html lang="${en ? 'en' : 'pt-BR'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#E6FBF6;font-family:Inter,Segoe UI,Arial,sans-serif"><div style="max-width:540px;margin:0 auto;padding:28px 16px">
<div style="background:#0C4137;background-image:linear-gradient(135deg,#0C4137,#04110f);border-radius:16px 16px 0 0;padding:20px 24px"><span style="font-weight:800;font-size:24px;letter-spacing:-1px;color:#ffffff">fision<span style="color:#06D6A0">.</span></span><div style="font-size:10px;letter-spacing:3px;color:#8fd9c2;margin-top:2px">${en ? 'PRACTICE MANAGEMENT FOR PHYSIOTHERAPISTS' : 'GESTÃO PARA FISIOTERAPEUTAS'}</div></div>
<div style="background:#ffffff;border:1px solid #cdeee3;border-top:0;border-radius:0 0 16px 16px;padding:26px 24px">${ps}${btn}</div>
${footer ? `<p style="font-size:12px;color:#4b6b63;margin-top:16px">${esc(footer.text)}: <a href="${esc(footer.url)}" style="color:#4b6b63">${en ? 'unsubscribe' : 'descadastrar'}</a></p>` : `<p style="font-size:12px;color:#4b6b63;margin-top:16px">${en ? 'Automatic message from Fision. Please do not reply to this email.' : 'Mensagem automática da Fision. Não responda a este e-mail.'}</p>`}</div></body></html>`;
  return { subject, text, html, paragraphs: paragraphs.map((p) => fill(p, false)), button: url ? fill(t.button || (en ? 'Open' : 'Abrir'), false) : null };
}

// Usado pelo sistema: render('esqueci_senha', { nome, clinica, validade }, url)
// Em inglês: o texto de emailTemplatesEn.js (as edições do /admin valem para o português)
async function render(key, vars, url, opts = {}) {
  const t = await load(key);
  if (opts.lang === 'en' && EN[key]) return compose({ ...t, ...EN[key] }, vars, url, opts);
  return compose(t, vars, url, opts);
}
async function list() {
  // uma consulta só (várias consultas simultâneas na mesma conexão travam o pooler do Supabase)
  const rows = Object.fromEntries((await currentSql().unsafe('SELECT * FROM saas.email_templates')).map((r) => [r.key, r]));
  return Object.keys(DEFAULTS).map((k) => {
    const t = merge(k, rows[k]);
    return { key: k, group: t.group, optional: !!t.optional, enabled: t.enabled, name: t.name, when: t.when, vars: t.vars, link: t.link, subject: t.subject, body: t.body, button: t.button,
      customized: t.customized, updated_at: t.updated_at, updated_by: t.updated_by };
  });
}
async function save(key, t, by) {
  if (!DEFAULTS[key]) throw Object.assign(new Error('Modelo desconhecido'), { status: 404 });
  const v = check(key, t);
  const enabled = DEFAULTS[key].optional ? t.enabled !== false : true;
  await sql.unsafe(`INSERT INTO saas.email_templates(key, subject, body, button, enabled, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (key) DO UPDATE SET subject=excluded.subject, body=excluded.body, button=excluded.button, enabled=excluded.enabled, updated_at=now(), updated_by=excluded.updated_by`,
  [key, v.subject, v.body, v.button, enabled, by]);
}
async function reset(key) {
  if (!DEFAULTS[key]) throw Object.assign(new Error('Modelo desconhecido'), { status: 404 });
  // volta o texto ao padrão, mas mantém a escolha de ligado/desligado
  const row = (await sql.unsafe('SELECT enabled FROM saas.email_templates WHERE key=$1', [key]))[0];
  if (row && row.enabled === false) {
    const d = DEFAULTS[key];
    await sql.unsafe('UPDATE saas.email_templates SET subject=$2, body=$3, button=$4, updated_at=now() WHERE key=$1', [key, d.subject, d.body, d.button]);
  } else await sql.unsafe('DELETE FROM saas.email_templates WHERE key=$1', [key]);
}
// liga/desliga um modelo opcional sem mexer no texto
async function setEnabled(key, enabled, by) {
  const d = DEFAULTS[key];
  if (!d) throw Object.assign(new Error('Modelo desconhecido'), { status: 404 });
  if (!d.optional) throw Object.assign(new Error('Este e-mail é essencial e não pode ser desligado'), { status: 400 });
  const t = await load(key);
  await sql.unsafe(`INSERT INTO saas.email_templates(key, subject, body, button, enabled, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (key) DO UPDATE SET enabled=excluded.enabled, updated_at=now(), updated_by=excluded.updated_by`, [key, t.subject, t.body, t.button, !!enabled, by]);
}
async function isEnabled(key) { return (await load(key)).enabled; }
// prévia de um texto ainda não salvo, com dados de exemplo
function preview(key, t) {
  if (!DEFAULTS[key]) throw Object.assign(new Error('Modelo desconhecido'), { status: 404 });
  const v = check(key, t);
  return compose({ ...DEFAULTS[key], ...v }, SAMPLE, DEFAULTS[key].link ? (DEFAULTS[key].choicePath ? `https://app.exemplo.com.br/app#/${DEFAULTS[key].choicePath}` : 'https://app.exemplo.com.br/#/link-de-exemplo') : null);
}

module.exports = { DEFAULTS, SAMPLE, render, list, save, reset, preview, check, setEnabled, isEnabled, compose, VAR_RE };
