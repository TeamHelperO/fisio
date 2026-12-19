'use strict';
// WhatsApp da Fision (o número da PLATAFORMA, conectado pelo QR Code no /admin → WhatsApp da Fision).
// Diferente do WhatsApp de cada clínica (que fala com os pacientes dela), este número fala com os fisioterapeutas:
//  - boas-vindas a cada novo cadastro (mensagem de serviço);
//  - agenda do dia para quem pediu (Configurações → Minha conta), de manhã;
//  - lembretes de remarketing (último dia do teste, teste terminou, sentimos sua falta) e campanhas feitas no /admin,
//    SÓ para quem concordou em receber (opt-in no cadastro ou em Minha conta). Toda mensagem desse tipo leva
//    "responda SAIR", e a resposta SAIR desliga na hora.
// Para não arriscar o número (o WhatsApp bloqueia disparo em massa), os envios saem um a um, com intervalo.
const crypto = require('crypto');
const { sql, q, currentSql, withClinic, getClinic } = require('./core');
const { HttpError } = require('./http');
const evo = require('./evolution');
const coupons = require('./coupons');
const waMedia = require('./waMedia');

const DAY = 86400e3;
const MAX_TEXT = 1500;
const MEDIA_BLOCKED = 'O servidor do WhatsApp não liberou o envio de arquivos (rota /message/sendMedia da Evolution). A campanha foi pausada sem enviar para ninguém. Troque para "Como link" ou libere essa rota no servidor e continue.';
const OPTOUT = '\n\n_Para não receber mais mensagens como esta, responda SAIR._';
const DEFAULTS = {
  welcome: { on: true, text: 'Olá, {nome}! 👋 Seja muito bem-vindo(a) à Fision!\n\nA conta da {clinica} está pronta e você tem {dias} dias de teste grátis.\n\nPrecisa de ajuda para começar? Responda esta mensagem ou clique em "Suporte" dentro do sistema: tiramos suas dúvidas e podemos fazer a implantação junto com você.\n\nAcesse: {link}' },
  checkin: { on: true, text: 'Oi, {nome}! Tudo bem? 😊 Já faz {dias} dias que a {clinica} está testando a Fision. Como está sendo usar o sistema?\n\nFicou alguma dúvida ou travou em alguma parte? É só responder esta mensagem que a gente te ajuda. Se quiser, fazemos a configuração junto com você.' },
  activation: { on: true, text: 'Oi, {nome}! Aqui é da Fision 👋 A {clinica} já fez {feitos} de 5 primeiros passos no sistema.\n\nO próximo é: {proximo}. Quer ajuda? Responda esta mensagem que a gente faz junto com você — leva uns 10 minutos.\n\nAcesse: {link}' },
  agenda: { on: true, text: 'Bom dia, {nome}! ☀️ Sua agenda de hoje, {data}:\n\n{agenda}\n\nBom trabalho!' },
  auto: {
    feedback_offer: { on: true, text: 'Oi, {nome}! 🎁 A {clinica} está no 6º dia de teste da Fision e queremos muito saber a sua opinião.\n\nConte em 2 minutos o que está achando e o que podemos melhorar, e ganhe {desconto} ao assinar: {link}' },
    trial_last: { on: true, text: 'Oi, {nome}! Hoje é o último dia do teste grátis da {clinica} na Fision. Para continuar usando sem interrupção, assine aqui: {link}' },
    trial_ended: { on: true, text: 'Oi, {nome}! O teste da {clinica} terminou, mas os seus dados continuam guardados na Fision. Quando quiser voltar, é só assinar: {link}\n\nFicou alguma dúvida? É só responder esta mensagem.' },
    inactive: { on: true, text: 'Oi, {nome}! Sentimos sua falta na Fision 💚 Faz {dias} dias que ninguém da {clinica} entra no sistema. Precisa de ajuda com alguma coisa? É só responder.' },
  },
};
const AUTO_LABEL = { feedback_offer: 'Opinião com desconto (6º dia do teste)', trial_last: 'Último dia do teste grátis', trial_ended: 'Teste terminou (3 dias depois)', inactive: 'Assinante sem entrar há 7 dias' };
// nome de cada tipo de envio automático, no histórico das conversas
const AUTO_KIND = { boas_vindas: 'boas-vindas', agenda: 'agenda do dia', acompanhamento: 'acompanhamento do 3º dia', ativacao: 'ajuda com os primeiros passos',
  ...Object.fromEntries(Object.entries(AUTO_LABEL).map(([k, v]) => [`auto:${k}`, v.toLowerCase()])) };
const AUDIENCES = { todos: 'Todos que aceitaram', em_teste: 'Clínicas em teste grátis', assinantes: 'Clínicas assinantes', sem_assinatura: 'Teste terminou ou assinatura inativa' };
const STOP_WORDS = ['sair', 'parar', 'pare', 'stop', 'descadastrar', 'cancelar inscricao', 'nao quero receber'];

// número para envio: só dígitos; sem "+", formato nacional do Brasil (DDD + número)
function waNumber(phone) {
  const raw = String(phone || '').trim();
  let d = raw.replace(/\D/g, '');
  if (!raw.startsWith('+')) { d = d.replace(/^0+/, ''); if (d.length === 10 || d.length === 11) d = `55${d}`; }
  return d.length >= 10 && d.length <= 15 ? d : null;
}
// chave de comparação (o WhatsApp às vezes omite o 9º dígito dos celulares do Brasil)
function phoneKey(digits) {
  const d = String(digits || '').replace(/\D/g, '');
  return d.startsWith('55') && (d.length === 12 || d.length === 13) ? d.slice(0, 4) + d.slice(-8) : d;
}
const fill = (text, vars) => String(text || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m)).trim();
const localParts = (ms, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
  .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// intervalo entre envios (WA_PLATFORM_DELAY_MS=0 nos testes)
const gap = () => { const base = process.env.WA_PLATFORM_DELAY_MS !== undefined ? Number(process.env.WA_PLATFORM_DELAY_MS) : 2500; return base ? base + Math.floor(Math.random() * base * 0.6) : 0; };

module.exports = function platformWa({ APP_URL, clinicAccess, sha, onboarding }) {
  const db = () => currentSql();
  async function account() { return (await db().unsafe('SELECT * FROM saas.platform_whatsapp WHERE id=1'))[0] || null; }
  function settingsOf(a) {
    let s = {}; try { s = a?.settings ? JSON.parse(a.settings) : {}; } catch { /* inválido */ }
    const auto = {}; for (const k of Object.keys(DEFAULTS.auto)) auto[k] = { ...DEFAULTS.auto[k], ...(s.auto?.[k] || {}) };
    return { welcome: { ...DEFAULTS.welcome, ...(s.welcome || {}) }, checkin: { ...DEFAULTS.checkin, ...(s.checkin || {}) }, activation: { ...DEFAULTS.activation, ...(s.activation || {}) }, agenda: { ...DEFAULTS.agenda, ...(s.agenda || {}) }, auto };
  }
  const connected = (a) => !!(a && a.state === 'open' && evo.enabled());

  // ---------- Conversas (CRM): tudo o que entra e sai pelo número da Fision ----------
  // chave da conversa: pelo número (sem o 9º dígito) ou, sem número, pelo jid @lid
  function chatKeyOf(jids, number) {
    const pn = number ? `${number}@s.whatsapp.net` : jids.find((j) => j.endsWith('@s.whatsapp.net'));
    if (pn) { const d = pn.split('@')[0].replace(/\D/g, ''); return { key: phoneKey(d), phone: d, jid: pn }; }
    const lid = jids.find((j) => j.endsWith('@lid'));
    return lid ? { key: lid, phone: null, jid: lid } : null;
  }
  // texto legível de uma mensagem do WhatsApp (mídia vira uma etiqueta entre colchetes)
  function msgText(m) {
    const x = m.message || {};
    const inner = x.ephemeralMessage?.message || x.viewOnceMessage?.message || x.viewOnceMessageV2?.message || x;
    if (inner.conversation) return inner.conversation;
    if (inner.extendedTextMessage?.text) return inner.extendedTextMessage.text;
    const cap = (label, o) => (o?.caption ? `[${label}] ${o.caption}` : `[${label}]`);
    if (inner.imageMessage) return cap('Imagem', inner.imageMessage);
    if (inner.videoMessage) return cap('Vídeo', inner.videoMessage);
    if (inner.audioMessage) return '[Áudio]';
    if (inner.documentMessage) return `[Documento] ${inner.documentMessage.fileName || ''}`.trim();
    if (inner.documentWithCaptionMessage) return `[Documento] ${inner.documentWithCaptionMessage.message?.documentMessage?.fileName || ''}`.trim();
    if (inner.stickerMessage) return '[Figurinha]';
    if (inner.locationMessage) return '[Localização]';
    if (inner.contactMessage || inner.contactsArrayMessage) return '[Contato]';
    if (inner.buttonsResponseMessage) return inner.buttonsResponseMessage.selectedDisplayText || '[Resposta]';
    if (inner.listResponseMessage) return inner.listResponseMessage.title || '[Resposta]';
    return null; // reações, confirmações de leitura etc.: não entram na conversa
  }
  // grava uma mensagem na conversa (cria a conversa se preciso). direction: 'in' | 'out'
  // who: 'cliente' (recebida), 'equipe' (resposta pelo /admin), 'celular' (enviada pelo aparelho), 'auto' (automática)
  async function recordMessage({ jids = [], number = null, waId = null, body, who, author = null, name = null, at = null }) {
    const k = chatKeyOf(jids, number);
    if (!k || !body) return null;
    if (waId && (await sql.unsafe('SELECT 1 FROM saas.wa_chat_messages WHERE wa_id=$1', [waId]))[0]) return null; // eco de algo já gravado
    const contact = (await sql.unsafe('SELECT clinic_id, user_id, name FROM saas.user_whatsapp WHERE phone_key=$1 OR jid = ANY($2::text[]) ORDER BY updated_at DESC LIMIT 1',
      [k.phone ? k.key : '', jids.length ? jids : [k.jid]]))[0];
    const incoming = who === 'cliente';
    const [chat] = await sql.unsafe(`INSERT INTO saas.wa_chats(chat_key, jid, phone, name, clinic_id, user_id) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (chat_key) DO UPDATE SET jid=COALESCE(excluded.jid, saas.wa_chats.jid), phone=COALESCE(excluded.phone, saas.wa_chats.phone),
        name=CASE WHEN $7 THEN excluded.name ELSE COALESCE(saas.wa_chats.name, excluded.name) END,
        clinic_id=COALESCE(excluded.clinic_id, saas.wa_chats.clinic_id), user_id=COALESCE(excluded.user_id, saas.wa_chats.user_id)
      RETURNING id`, [k.key, k.jid, k.phone, contact?.name || (incoming ? name : null) || null, contact?.clinic_id ?? null, contact?.user_id ?? null, !!contact?.name]);
    const when = at ? new Date(at) : new Date();
    const [msg] = await sql.unsafe(`INSERT INTO saas.wa_chat_messages(chat_id, wa_id, direction, author_name, body, created_at) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (wa_id) DO NOTHING RETURNING *`, [chat.id, waId, incoming ? 'in' : 'out', author, String(body).slice(0, 4000), when.toISOString()]);
    if (!msg) return null;
    const preview = String(body).slice(0, 160);
    if (incoming) await sql.unsafe("UPDATE saas.wa_chats SET status='aberto', unread=unread+1, preview=$2, last_message_at=$3, last_in_at=$3 WHERE id=$1", [chat.id, preview, when.toISOString()]);
    else if (who === 'auto') await sql.unsafe('UPDATE saas.wa_chats SET preview=$2, last_message_at=GREATEST(last_message_at, $3) WHERE id=$1', [chat.id, preview, when.toISOString()]);
    else await sql.unsafe("UPDATE saas.wa_chats SET status=CASE WHEN status='resolvido' THEN status ELSE 'respondido' END, unread=0, preview=$2, last_message_at=$3 WHERE id=$1", [chat.id, preview, when.toISOString()]);
    return { chatId: chat.id, message: msg };
  }

  // envio registrado: a "ref" garante que a mesma mensagem nunca sai duas vezes
  async function deliver(a, { ref, kind, clinicId = null, userId = null, phone, text, timeoutMs, media = null }) {
    const number = waNumber(phone);
    if (!number) return { skipped: 'sem número' };
    const claim = await db().unsafe(`INSERT INTO saas.wa_platform_log(ref, kind, clinic_id, user_id, phone, status) VALUES ($1,$2,$3,$4,$5,'enviando')
      ON CONFLICT (ref) DO NOTHING RETURNING id`, [ref, kind, clinicId, userId, number]);
    if (!claim.length) return { skipped: 'já enviado' };
    try {
      let r;
      if (media) {
        // arquivo pela Evolution: se o servidor não tem a rota de mídia, libera o destinatário para tentar de novo e avisa
        try { r = await evo.sendMedia(a.instance, number, { ...media, caption: text.slice(0, 4000) }); }
        catch (e) {
          if (e.upstream === 404) { await db().unsafe('DELETE FROM saas.wa_platform_log WHERE id=$1', [claim[0].id]); throw Object.assign(new Error(MEDIA_BLOCKED), { mediaBlocked: true }); }
          throw e;
        }
      } else r = await evo.sendText(a.instance, number, text.slice(0, 4000), { timeoutMs });
      await db().unsafe("UPDATE saas.wa_platform_log SET status='enviado' WHERE id=$1", [claim[0].id]);
      if (r.jid && userId) await db().unsafe('UPDATE saas.user_whatsapp SET jid=$3 WHERE clinic_id=$1 AND user_id=$2', [clinicId, userId, r.jid]).catch(() => {});
      // fica no histórico da conversa (aparece em /admin → Suporte → Conversas se a pessoa responder)
      await recordMessage({ number, jids: r.jid ? [r.jid] : [], waId: r.id, body: text.slice(0, 4000), who: 'auto', author: `Automática (${AUTO_KIND[kind] || (kind.startsWith('campanha:') ? 'campanha' : kind)})` })
        .catch((e) => console.error('WhatsApp da Fision: mensagem automática não registrada na conversa', e.message));
      return { sent: true };
    } catch (e) {
      if (e.mediaBlocked) throw e;
      await db().unsafe("UPDATE saas.wa_platform_log SET status='falhou', error=$2 WHERE id=$1", [claim[0].id, String(e.message).slice(0, 300)]);
      return { failed: true, error: e.message };
    }
  }

  // ---------- cadastro: guarda o número e a escolha, e manda as boas-vindas ----------
  async function saveContact(clinicId, userId, name, phone, { marketing, agenda, source } = {}) {
    const number = waNumber(phone);
    const cur = (await db().unsafe('SELECT * FROM saas.user_whatsapp WHERE clinic_id=$1 AND user_id=$2', [clinicId, userId]))[0];
    const mk = marketing === undefined ? !!cur?.marketing : !!marketing;
    const ag = agenda === undefined ? !!cur?.agenda : !!agenda;
    await db().unsafe(`INSERT INTO saas.user_whatsapp(clinic_id, user_id, name, phone, phone_key, marketing, marketing_at, marketing_revoked_at, marketing_source, agenda)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (clinic_id, user_id) DO UPDATE SET name=excluded.name, phone=excluded.phone, phone_key=excluded.phone_key, agenda=excluded.agenda,
        jid=CASE WHEN saas.user_whatsapp.phone_key IS DISTINCT FROM excluded.phone_key THEN NULL ELSE saas.user_whatsapp.jid END,
        marketing=excluded.marketing,
        marketing_at=CASE WHEN excluded.marketing AND NOT saas.user_whatsapp.marketing THEN now() ELSE saas.user_whatsapp.marketing_at END,
        marketing_revoked_at=CASE WHEN NOT excluded.marketing AND saas.user_whatsapp.marketing THEN now() ELSE saas.user_whatsapp.marketing_revoked_at END,
        marketing_source=CASE WHEN excluded.marketing AND NOT saas.user_whatsapp.marketing THEN excluded.marketing_source ELSE saas.user_whatsapp.marketing_source END,
        updated_at=now()`,
    [clinicId, userId, name || null, phone || null, number ? phoneKey(number) : null, mk, mk ? new Date() : null, mk ? null : (cur?.marketing ? new Date() : null), source || null, ag]);
  }
  async function onSignup(clinic, user, phone, marketing, trialDays) {
    if ((clinic.lang || 'pt') !== 'pt') return; // o WhatsApp da Fision fala português: clínicas de fora não recebem
    try {
      await saveContact(clinic.id, user.id, user.name, phone, { marketing, agenda: false, source: 'cadastro' });
      const a = await account();
      if (!connected(a)) return;
      const cfg = settingsOf(a);
      if (!cfg.welcome.on) return;
      const text = fill(cfg.welcome.text, { nome: String(user.name || '').split(' ')[0], clinica: clinic.name, dias: String(trialDays), link: `${APP_URL}/app` });
      await deliver(a, { ref: `welcome:${clinic.id}:${user.id}`, kind: 'boas_vindas', clinicId: clinic.id, userId: user.id, phone, text, timeoutMs: 8000 });
    } catch (e) { console.error('WhatsApp da Fision: boas-vindas', clinic.id, e.message); }
  }

  // ---------- rotina (cron do WhatsApp): agenda do dia, lembretes e campanhas em andamento ----------
  async function agendaText(clinic, c, tz, today) {
    return withClinic(clinic, async () => {
      const u = await q.get('SELECT id, name, role, active FROM users WHERE id=?', c.user_id);
      if (!u || !u.active) return null;
      const mine = u.role === 'fisio';
      const rows = await q.all(`SELECT a.start, a.kind, p.name FROM appointments a JOIN patients p ON p.id=a.patient_id
        WHERE a.start LIKE ? AND a.status IN ('agendado','confirmado') ${mine ? 'AND a.professional_id=?' : ''} ORDER BY a.start`, `${today}%`, ...(mine ? [u.id] : []));
      if (!rows.length) return null;
      // só o primeiro nome e a inicial do sobrenome do paciente (o mínimo para reconhecer)
      const short = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0]; };
      return { name: u.name, list: rows.map((r) => `• ${r.start.slice(11, 16)}  ${short(r.name)}`).join('\n'), n: rows.length };
    });
  }
  async function sweep({ deadlineMs = 20000, now = Date.now() } = {}) {
    const out = { agenda: 0, acompanhamento: 0, ativacao: 0, lembretes: 0, campanhas: 0, falhas: 0 };
    const anyHour = process.env.WA_PLATFORM_ANY_HOUR === '1'; // só nos testes: ignora as faixas de horário
    const a = await account();
    if (!connected(a)) return out;
    const cfg = settingsOf(a);
    const start = Date.now();
    const late = () => Date.now() - start > deadlineMs;
    const count = (r, k) => { if (r.sent) out[k]++; if (r.failed) out.falhas++; return r.sent || r.failed; };

    // agenda do dia: de manhã (das 5h às 11h no fuso da clínica), uma vez por dia
    if (cfg.agenda.on) {
      const rows = await sql.unsafe('SELECT w.*, c.timezone FROM saas.user_whatsapp w JOIN saas.clinics c ON c.id=w.clinic_id WHERE w.agenda AND w.phone IS NOT NULL AND c.lang = $$pt$$ ORDER BY w.clinic_id, w.user_id');
      for (const c of rows) {
        if (late()) return out;
        const lp = localParts(now, c.timezone); const hour = Number(lp.hour);
        if (!anyHour && (hour < 5 || hour > 11)) continue;
        const today = `${lp.year}-${lp.month}-${lp.day}`;
        const ref = `agenda:${c.clinic_id}:${c.user_id}:${today}`;
        if ((await sql.unsafe('SELECT 1 FROM saas.wa_platform_log WHERE ref=$1', [ref]))[0]) continue;
        const clinic = await getClinic(c.clinic_id);
        if (!clinic || clinicAccess(clinic).mode !== 'full') continue;
        const ag = await agendaText(clinic, c, c.timezone, today).catch((e) => { console.error('Agenda do dia', c.clinic_id, e.message); return null; });
        if (!ag) continue;
        const data = `${today.slice(8, 10)}/${today.slice(5, 7)}`;
        const text = fill(cfg.agenda.text, { nome: String(ag.name || '').split(' ')[0], data, agenda: ag.list, total: String(ag.n), clinica: clinic.name });
        if (count(await deliver(a, { ref, kind: 'agenda', clinicId: c.clinic_id, userId: c.user_id, phone: c.phone, text }), 'agenda')) await sleep(Math.min(gap(), 800)); // mensagem de serviço pedida pela pessoa: intervalo curto
      }
    }

    // acompanhamento do 3º dia de teste: "como está sendo usar o sistema?" (mensagem de suporte, uma vez por pessoa)
    // vai para quem se cadastrou com WhatsApp, mesmo sem aceitar novidades; não vai para quem respondeu SAIR
    if (cfg.checkin.on) {
      const rows = await sql.unsafe(`SELECT DISTINCT ON (w.phone_key) w.*, c.timezone FROM saas.user_whatsapp w JOIN saas.clinics c ON c.id=w.clinic_id
        WHERE w.phone_key IS NOT NULL AND w.marketing_revoked_at IS NULL AND c.subscription_status IS NULL AND c.manual_access IS NULL AND c.lang = 'pt'
          AND c.created_at <= to_timestamp($1) - interval '3 days' AND c.created_at > to_timestamp($1) - interval '6 days' AND c.trial_ends_at > to_timestamp($1)
        ORDER BY w.phone_key, w.clinic_id, w.user_id`, [now / 1000]);
      for (const c of rows) {
        if (late()) return out;
        const hour = Number(localParts(now, c.timezone).hour);
        if (!anyHour && (hour < 9 || hour > 20)) continue;
        const ref = `checkin:${c.clinic_id}:${c.user_id}`;
        if ((await sql.unsafe('SELECT 1 FROM saas.wa_platform_log WHERE ref=$1', [ref]))[0]) continue;
        const clinic = await getClinic(c.clinic_id);
        if (!clinic) continue;
        const dias = String(Math.max(3, Math.floor((now - new Date(clinic.created_at).getTime()) / DAY)));
        const text = fill(cfg.checkin.text, { nome: String(c.name || '').split(' ')[0], clinica: clinic.name, dias, link: `${APP_URL}/app` });
        if (count(await deliver(a, { ref, kind: 'acompanhamento', clinicId: c.clinic_id, userId: c.user_id, phone: c.phone, text }), 'acompanhamento')) await sleep(gap());
      }
    }

    // ajuda com os primeiros passos: entre 1 e 3 dias de teste, para quem ainda não ativou a conta (menos de 3 passos)
    // mensagem de suporte, uma vez por pessoa; como o acompanhamento, vai mesmo sem aceitar novidades (não vai para quem respondeu SAIR)
    if (cfg.activation.on && onboarding) {
      const rows = await sql.unsafe(`SELECT DISTINCT ON (w.phone_key) w.*, c.timezone FROM saas.user_whatsapp w JOIN saas.clinics c ON c.id=w.clinic_id
        WHERE w.phone_key IS NOT NULL AND w.marketing_revoked_at IS NULL AND c.subscription_status IS NULL AND c.manual_access IS NULL AND c.lang = 'pt' AND c.activated_at IS NULL
          AND c.created_at <= to_timestamp($1) - interval '20 hours' AND c.created_at > to_timestamp($1) - interval '3 days' AND c.trial_ends_at > to_timestamp($1)
        ORDER BY w.phone_key, w.clinic_id, w.user_id`, [now / 1000]);
      for (const c of rows) {
        if (late()) return out;
        const hour = Number(localParts(now, c.timezone).hour);
        if (!anyHour && (hour < 9 || hour > 20)) continue;
        const ref = `ativacao:${c.clinic_id}:${c.user_id}`;
        if ((await sql.unsafe('SELECT 1 FROM saas.wa_platform_log WHERE ref=$1', [ref]))[0]) continue;
        // no máximo uma mensagem da Fision por número a cada ~20 h (as boas-vindas saem no dia do cadastro)
        if ((await sql.unsafe("SELECT 1 FROM saas.wa_platform_log WHERE phone=$1 AND status='enviado' AND created_at > now() - interval '20 hours'", [waNumber(c.phone)]))[0]) continue;
        const clinic = await getClinic(c.clinic_id);
        if (!clinic) continue;
        const p = await onboarding.refresh(clinic).catch((e) => { console.error('Primeiros passos', c.clinic_id, e.message); return null; });
        if (!p || p.activated_at) continue;
        const nx = onboarding.nextStep(p.done);
        const text = fill(cfg.activation.text, { nome: String(c.name || '').split(' ')[0], clinica: clinic.name, feitos: String(p.count),
          proximo: nx ? onboarding.LABELS[nx].toLowerCase() : 'emitir o primeiro recibo', link: `${APP_URL}/app` });
        if (count(await deliver(a, { ref, kind: 'ativacao', clinicId: c.clinic_id, userId: c.user_id, phone: c.phone, text }), 'ativacao')) await sleep(gap());
      }
    }

    // lembretes de remarketing: só quem aceitou; das 9h às 20h; no máximo 1 por número a cada ~20 h
    const contacts = await sql.unsafe(`SELECT DISTINCT ON (w.phone_key) w.*, c.name clinic_name, c.timezone FROM saas.user_whatsapp w JOIN saas.clinics c ON c.id=w.clinic_id
      WHERE w.marketing AND w.phone_key IS NOT NULL AND c.lang = 'pt' ORDER BY w.phone_key, w.clinic_id, w.user_id`);
    for (const c of contacts) {
      if (late()) return out;
      const hour = Number(localParts(now, c.timezone).hour);
      if (!anyHour && (hour < 9 || hour > 20)) continue;
      const clinic = await getClinic(c.clinic_id);
      if (!clinic || clinic.manual_access) continue;
      const acc = clinicAccess(clinic);
      const trialEnd = new Date(clinic.trial_ends_at).getTime();
      const paying = ['active', 'trialing', 'past_due'].includes(clinic.subscription_status);
      const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
      const vars = { nome: String(c.name || '').split(' ')[0], clinica: clinic.name, link: `${APP_URL}/app#/configuracoes/assinatura` };
      let step = null;
      const offer = cfg.auto.feedback_offer.on && !paying && !clinic.subscription_status && trialEnd > now && !clinic.feedback_offer_at && coupons.offerEligible(clinic, now) ? await coupons.offerCoupon() : null;
      if (offer && !(await sql.unsafe("SELECT 1 FROM saas.wa_platform_log WHERE kind='auto:feedback_offer' AND clinic_id=$1 AND status='enviado' LIMIT 1", [clinic.id]))[0]) {
        vars.desconto = `${offer.percent}% de desconto ${coupons.monthsLabel(offer.months)}`; vars.link = `${APP_URL}/app#/sugestoes?oferta=1`;
        step = ['feedback_offer', `auto:feedback_offer:${c.phone_key}:${clinic.id}`];
      } else if (!paying && !clinic.subscription_status && trialEnd > now && trialEnd - now <= DAY) step = ['trial_last', `auto:trial_last:${c.phone_key}:${ymd(trialEnd)}`];
      else if (!paying && acc.reason === 'trial_ended' && now - trialEnd >= 3 * DAY && now - trialEnd < 10 * DAY) step = ['trial_ended', `auto:trial_ended:${c.phone_key}:${clinic.id}`];
      else if (paying && clinic.last_seen_at && now - new Date(clinic.last_seen_at).getTime() >= 7 * DAY) {
        const ls = new Date(clinic.last_seen_at).getTime();
        vars.dias = String(Math.floor((now - ls) / DAY)); vars.link = `${APP_URL}/app`;
        step = ['inactive', `auto:inactive:${c.phone_key}:${ymd(ls)}`];
      }
      if (!step || !cfg.auto[step[0]].on) continue;
      if ((await sql.unsafe("SELECT 1 FROM saas.wa_platform_log WHERE phone=$1 AND kind LIKE 'auto:%' AND status='enviado' AND created_at > now() - interval '20 hours'", [waNumber(c.phone)]))[0]) continue;
      const text = fill(cfg.auto[step[0]].text, vars) + OPTOUT;
      if (count(await deliver(a, { ref: step[1], kind: `auto:${step[0]}`, clinicId: c.clinic_id, userId: c.user_id, phone: c.phone, text }), 'lembretes')) await sleep(gap());
    }

    // campanhas iniciadas no /admin que ainda não terminaram
    for (const cp of await sql.unsafe("SELECT * FROM saas.wa_campaigns WHERE status='enviando' ORDER BY id")) {
      if (late()) return out;
      let r;
      try { r = await sendCampaign(a, cp, { deadlineMs: deadlineMs - (Date.now() - start) }); }
      catch (e) { console.error('WhatsApp da Fision: campanha pausada', cp.id, e.message); continue; } // ex.: servidor sem envio de arquivos
      out.campanhas += r.sent; out.falhas += r.failed;
    }
    return out;
  }

  // ---------- campanhas ----------
  async function audience(aud) {
    const rows = await db().unsafe(`SELECT DISTINCT ON (w.phone_key) w.*, c.name clinic_name FROM saas.user_whatsapp w JOIN saas.clinics c ON c.id=w.clinic_id
      WHERE w.marketing AND w.phone_key IS NOT NULL AND c.lang = 'pt' ORDER BY w.phone_key, w.clinic_id, w.user_id`);
    const out = [];
    for (const r of rows) {
      if (aud === 'todos') { out.push(r); continue; }
      const clinic = await getClinic(r.clinic_id);
      if (!clinic) continue;
      const acc = clinicAccess(clinic);
      if (aud === 'em_teste' && acc.reason === 'trial') out.push(r);
      else if (aud === 'assinantes' && (acc.reason === 'subscription' || acc.reason === 'past_due')) out.push(r);
      else if (aud === 'sem_assinatura' && acc.mode === 'readonly') out.push(r);
    }
    return out;
  }
  // anexo da campanha: como link (/v/<código>) no fim do texto, ou o próprio arquivo pela Evolution
  async function campaignMedia(cp) {
    if (!cp.media_id) return { link: '', file: null };
    const m = await waMedia.byId(cp.media_id);
    if (!m || !m.ready) return { link: '', file: null };
    const kind = waMedia.TYPES[m.mime] || 'document';
    if (cp.media_mode === 'arquivo') return { link: '', file: { mediatype: kind, mimetype: m.mime, fileName: m.name, media: await waMedia.base64Of(m.id) } };
    const label = kind === 'video' ? '▶️ Assista' : kind === 'image' ? '🖼️ Veja a imagem' : '📄 Abra o arquivo';
    return { link: `\n\n${label}: ${APP_URL}/v/${m.token}`, file: null };
  }
  async function sendCampaign(a, cp, { deadlineMs = 20000 } = {}) {
    const start = Date.now(); let sent = 0; let failed = 0;
    const list = await audience(cp.audience);
    const att = await campaignMedia(cp);
    for (const r of list) {
      if (Date.now() - start > deadlineMs) break;
      const ref = `camp:${cp.id}:${r.phone_key}`;
      if ((await db().unsafe('SELECT 1 FROM saas.wa_platform_log WHERE ref=$1', [ref]))[0]) continue;
      const text = fill(cp.text, { nome: String(r.name || '').split(' ')[0], clinica: r.clinic_name, link: `${APP_URL}/app` }) + att.link + OPTOUT;
      let res;
      try { res = await deliver(a, { ref, kind: `campanha:${cp.id}`, clinicId: r.clinic_id, userId: r.user_id, phone: r.phone, text, media: att.file }); }
      catch (e) {
        if (!e.mediaBlocked) throw e;
        // o servidor não envia arquivos: pausa a campanha (ninguém fica marcado como enviado) e explica
        await db().unsafe("UPDATE saas.wa_campaigns SET status='pausada' WHERE id=$1", [cp.id]);
        throw new HttpError(400, e.message);
      }
      if (res.sent) sent++; if (res.failed) failed++;
      if (res.sent || res.failed) await sleep(gap());
    }
    const st = (await db().unsafe(`SELECT COUNT(*) FILTER (WHERE status='enviado')::int s, COUNT(*) FILTER (WHERE status='falhou')::int f FROM saas.wa_platform_log WHERE kind=$1`, [`campanha:${cp.id}`]))[0];
    const logged = new Set((await db().unsafe('SELECT ref FROM saas.wa_platform_log WHERE kind=$1', [`campanha:${cp.id}`])).map((r) => r.ref));
    const done = list.every((r) => logged.has(`camp:${cp.id}:${r.phone_key}`));
    await db().unsafe(`UPDATE saas.wa_campaigns SET sent=$2, failed=$3, total=GREATEST(total, $4), status=CASE WHEN $5::boolean THEN 'enviada' ELSE status END,
      finished_at=CASE WHEN $5::boolean THEN now() ELSE finished_at END WHERE id=$1`, [cp.id, st.s, st.f, list.length, done]);
    return { sent, failed, done };
  }

  // ---------- avisos da Evolution: conexão e respostas "SAIR" ----------
  // O endereço usado hoje tem o formato do das clínicas (/api/whatsapp/webhook/0/<código>: o gateway na frente da Evolution
  // só aceita esse formato). O whatsapp.js repassa o "clínica 0" para cá. O endereço antigo continua aceito.
  function registerWebhook({ route, checkRate, failRate }) {
    const hook = async (ctx) => {
      const key = `pwahook|${ctx.ip}`; await checkRate(key);
      const a = await account();
      const given = sha(String(ctx.params.secret || ''));
      if (!a?.hook_hash || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(a.hook_hash))) {
        await failRate(key, 20, 30);
        if (a) await sql.unsafe('UPDATE saas.platform_whatsapp SET last_bad_hook_at=now() WHERE id=1').catch(() => {});
        console.warn('WhatsApp da Fision: aviso recebido com endereço antigo ou inválido (use "Reconfigurar recebimento de mensagens" no /admin)');
        return { received: true };
      }
      let body = {}; try { body = JSON.parse(ctx.rawBody?.toString('utf8') || '{}'); } catch { return { received: true }; }
      const event = String(body.event || '').toLowerCase().replace(/_/g, '.');
      await sql.unsafe('UPDATE saas.platform_whatsapp SET last_hook_at=now(), last_hook_event=$1 WHERE id=1', [event.slice(0, 60) || null]).catch(() => {});
      if (event === 'connection.update') {
        const st = body.data?.state;
        if (st === 'open') { const phone = await evo.owner(a.instance).catch(() => null); await sql.unsafe("UPDATE saas.platform_whatsapp SET state='open', phone=COALESCE($1, phone), connected_at=COALESCE(connected_at, now()), updated_at=now() WHERE id=1", [phone]); }
        else if (st === 'close' || st === 'connecting') await sql.unsafe('UPDATE saas.platform_whatsapp SET state=$1, updated_at=now() WHERE id=1', [st]);
        return { received: true };
      }
      if (event !== 'messages.upsert') return { received: true };
      for (const m of [].concat(body.data || [])) {
        const k = m.key || {};
        const jids = [k.remoteJid, k.remoteJidAlt, k.senderPn, m.senderPn].filter((j) => typeof j === 'string' && /@(s\.whatsapp\.net|lid)$/.test(j));
        if (!jids.length) continue; // grupos, status e listas de transmissão ficam de fora
        // conversa no /admin: recebidas e também as enviadas pelo próprio celular (as do sistema já foram gravadas no envio)
        const txt = msgText(m);
        if (txt) {
          const at = Number(m.messageTimestamp) ? Number(m.messageTimestamp) * 1000 : null;
          await recordMessage({ jids, waId: k.id || null, body: txt, who: k.fromMe ? 'celular' : 'cliente', author: k.fromMe ? 'Celular da Fision' : (m.pushName || null), name: k.fromMe ? null : (m.pushName || null), at })
            .catch((e) => console.error('WhatsApp da Fision: mensagem não registrada na conversa', e.message));
        }
        if (k.fromMe) continue;
        const text = String(m.message?.conversation || m.message?.extendedTextMessage?.text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!STOP_WORDS.includes(text)) continue;
        const keys = jids.filter((j) => j.endsWith('@s.whatsapp.net')).map((j) => phoneKey(j.split('@')[0]));
        const upd = await sql.unsafe(`UPDATE saas.user_whatsapp SET marketing=false, marketing_revoked_at=now(), updated_at=now()
          WHERE marketing AND (phone_key = ANY($1::text[]) OR jid = ANY($2::text[])) RETURNING phone`, [keys, jids]);
        if (upd.length) {
          await evo.sendText(a.instance, waNumber(upd[0].phone), 'Pronto! Você não vai mais receber novidades e lembretes da Fision por aqui. Mensagens de serviço que você ativou (como a agenda do dia) continuam. Para mudar, acesse Configurações → Minha conta.').catch(() => {});
        }
      }
      return { received: true };
    };
    route('POST', '/api/fision-wa/webhook/:secret', hook, { public: true, webhook: true, raw: true });
    return hook;
  }

  // ---------- clínica: Configurações → Minha conta ----------
  function registerClinic({ route, audit, normPhone }) {
    route('GET', '/api/me/whatsapp', async (ctx) => {
      const r = (await db().unsafe('SELECT phone, marketing, agenda FROM saas.user_whatsapp WHERE clinic_id=$1 AND user_id=$2', [ctx.clinic.id, ctx.user.id]))[0];
      const a = await account();
      return { phone: r?.phone || '', marketing: !!r?.marketing, agenda: !!r?.agenda, available: connected(a), agenda_on: settingsOf(a).agenda.on };
    }, { always: true });
    route('PUT', '/api/me/whatsapp', async (ctx) => {
      const phone = String(ctx.body.phone ?? '').trim().slice(0, 30);
      const marketing = !!ctx.body.marketing; const agenda = !!ctx.body.agenda;
      if ((marketing || agenda) && !normPhone(phone)) throw new HttpError(400, 'Informe o seu WhatsApp com o código do país e o DDD (ex.: +55 (11) 98765-4321)');
      await saveContact(ctx.clinic.id, ctx.user.id, ctx.user.name, phone || null, { marketing, agenda, source: 'minha_conta' });
      await audit(ctx, 'alterou_whatsapp_fision', 'user', ctx.user.id, null, { novidades: marketing, agenda_do_dia: agenda });
      return { ok: true };
    }, { always: true });
  }

  // ---------- /admin → WhatsApp da Fision ----------
  // envio recusado porque a sessão do WhatsApp caiu na Evolution: marca como desconectado e explica o que fazer
  const DROPPED_MSG = 'A conexão do WhatsApp da Fision caiu no servidor da Evolution (as mensagens não entram nem saem). Abra "WhatsApp da Fision" e clique em "Reconectar" para ler o QR Code de novo com o celular da Fision.';
  async function dropped(a, e) {
    if (/connection closed|not connected|disconnected/i.test(`${e.detail || ''} ${e.message || ''}`)) {
      const live = await evo.state(a.instance).catch(() => null);
      await sql.unsafe("UPDATE saas.platform_whatsapp SET state=$1, updated_at=now() WHERE id=1", [live && live !== 'open' ? live : 'caiu']).catch(() => {});
      throw new HttpError(409, DROPPED_MSG);
    }
    throw e;
  }
  const hookBase = () => `${APP_URL}/api/whatsapp/webhook/0/`;
  function registerAdmin({ adminRoute, log }) {
    waMedia.registerAdmin(adminRoute, log); // arquivos das campanhas (vídeo, imagem ou PDF)
    adminRoute('GET', '/api/admin/whatsapp/media-support', async () => {
      const a = await account();
      if (!a?.instance) return { supported: null, reason: 'Conecte o WhatsApp da Fision primeiro.' };
      return { supported: await evo.mediaSupported(a.instance) };
    });
    const view = async () => {
      let a = await account();
      // situação real na Evolution (a conexão pode cair sem aviso; o banco guardava o último estado conhecido)
      if (a?.instance && evo.enabled()) {
        const live = await evo.state(a.instance).catch(() => null);
        if (live && live !== a.state && !(a.state === 'caiu' && live === 'open')) { // 'caiu': a Evolution diz conectado, mas recusa os envios
          await sql.unsafe('UPDATE saas.platform_whatsapp SET state=$1, updated_at=now() WHERE id=1', [live]);
          a = await account();
        }
      }
      const counts = (await sql.unsafe('SELECT COUNT(*) FILTER (WHERE marketing)::int marketing, COUNT(*) FILTER (WHERE agenda)::int agenda, COUNT(*) FILTER (WHERE phone IS NOT NULL)::int total FROM saas.user_whatsapp'))[0];
      const sent = (await sql.unsafe("SELECT kind, COUNT(*)::int n FROM saas.wa_platform_log WHERE status='enviado' AND created_at > now() - interval '30 days' GROUP BY kind")).reduce((o, r) => { const k = r.kind.startsWith('campanha:') ? 'campanhas' : r.kind.startsWith('auto:') ? 'lembretes' : r.kind; o[k] = (o[k] || 0) + r.n; return o; }, {});
      const campaigns = await sql.unsafe('SELECT * FROM saas.wa_campaigns ORDER BY id DESC LIMIT 50');
      return { configured: evo.enabled(), state: a?.state || null, phone: a?.phone || null, connected_at: a?.connected_at || null, settings: settingsOf(a), auto_labels: AUTO_LABEL, audiences: AUDIENCES, counts, sent_30d: sent, campaigns };
    };
    adminRoute('GET', '/api/admin/whatsapp', view);
    adminRoute('POST', '/api/admin/whatsapp/connect', async (ctx) => {
      if (!evo.enabled()) throw new HttpError(503, 'Configure o servidor da Evolution API em APIs e integrações (EVOLUTION_URL e EVOLUTION_API_KEY).');
      let a = await account();
      if (a?.state === 'open' && await evo.state(a.instance) === 'open') return { state: 'open', phone: a.phone };
      if (a?.state === 'caiu' && a.instance) await evo.remove(a.instance).catch(() => {}); // sessão travada: começa do zero (novo QR Code)
      const secret = crypto.randomBytes(24).toString('base64url');
      const instance = a?.instance || `fisio-0-${crypto.randomBytes(4).toString('hex')}-plataforma`; // mesmo padrão de nome das instâncias das clínicas (fisio-<id>-<código>-<nome>)
      try { await evo.createInstance(instance, hookBase() + secret); }
      catch (e) { throw new HttpError(502, e.upstream ? `O servidor da Evolution recusou a criação da instância (código ${e.upstream}${e.detail ? `: ${e.detail}` : ''}).` : e.message); }
      await sql.unsafe(`INSERT INTO saas.platform_whatsapp(id, instance, hook_hash, state) VALUES (1,$1,$2,'connecting')
        ON CONFLICT (id) DO UPDATE SET instance=excluded.instance, hook_hash=excluded.hook_hash, state='connecting', phone=NULL, connected_at=NULL, updated_at=now()`, [instance, sha(secret)]);
      await log(ctx, 'conectou_whatsapp_fision', instance);
      a = await account();
      if (await evo.state(instance) === 'open') return markOpen(a);
      return { state: 'connecting', ...(await evo.connect(instance)) };
    });
    async function markOpen(a) {
      const phone = (await evo.owner(a.instance).catch(() => null)) || a.phone;
      await sql.unsafe("UPDATE saas.platform_whatsapp SET state='open', phone=$1, connected_at=COALESCE(connected_at, now()), updated_at=now() WHERE id=1", [phone]);
      return { state: 'open', phone };
    }
    adminRoute('GET', '/api/admin/whatsapp/qr', async () => {
      const a = await account();
      if (!a?.instance) return { state: null };
      const st = await evo.state(a.instance);
      if (st === 'open') return markOpen(a);
      if (a.state === 'open') await sql.unsafe("UPDATE saas.platform_whatsapp SET state='close', updated_at=now() WHERE id=1");
      return { state: 'connecting', ...(await evo.connect(a.instance)) };
    });
    adminRoute('POST', '/api/admin/whatsapp/disconnect', async (ctx) => {
      const a = await account();
      if (a?.instance) await evo.remove(a.instance).catch(() => {});
      await sql.unsafe("UPDATE saas.platform_whatsapp SET instance=NULL, hook_hash=NULL, state='close', phone=NULL, connected_at=NULL, updated_at=now() WHERE id=1");
      await log(ctx, 'desconectou_whatsapp_fision', a?.phone ? `…${a.phone.slice(-4)}` : null);
      return { ok: true };
    });
    adminRoute('PUT', '/api/admin/whatsapp/settings', async (ctx) => {
      const a = await account();
      const cur = settingsOf(a); const b = ctx.body || {};
      const txt = (v, label) => { const s = String(v ?? '').replace(/\r\n/g, '\n').trim(); if (!s) throw new HttpError(400, `Escreva o texto: ${label}`); if (s.length > MAX_TEXT) throw new HttpError(400, `${label}: no máximo ${MAX_TEXT} caracteres`); return s; };
      const next = { welcome: { ...cur.welcome }, checkin: { ...cur.checkin }, activation: { ...cur.activation }, agenda: { ...cur.agenda }, auto: { ...cur.auto } };
      if (b.welcome) next.welcome = { on: !!b.welcome.on, text: txt(b.welcome.text, 'boas-vindas') };
      if (b.checkin) next.checkin = { on: !!b.checkin.on, text: txt(b.checkin.text, 'acompanhamento do 3º dia') };
      if (b.activation) next.activation = { on: !!b.activation.on, text: txt(b.activation.text, 'ajuda com os primeiros passos') };
      if (b.agenda) { next.agenda = { on: !!b.agenda.on, text: txt(b.agenda.text, 'agenda do dia') }; if (!next.agenda.text.includes('{agenda}')) throw new HttpError(400, 'O texto da agenda do dia precisa ter {agenda} (onde entra a lista de horários)'); }
      for (const k of Object.keys(DEFAULTS.auto)) if (b.auto?.[k]) next.auto[k] = { on: !!b.auto[k].on, text: txt(b.auto[k].text, AUTO_LABEL[k]) };
      await sql.unsafe(`INSERT INTO saas.platform_whatsapp(id, settings) VALUES (1,$1) ON CONFLICT (id) DO UPDATE SET settings=excluded.settings, updated_at=now()`, [JSON.stringify(next)]);
      await log(ctx, 'alterou_mensagens_whatsapp_fision', null);
      return view();
    });
    adminRoute('POST', '/api/admin/whatsapp/test', async (ctx) => {
      const a = await account();
      if (!connected(a)) throw new HttpError(400, 'Conecte o WhatsApp da Fision primeiro.');
      const number = waNumber(ctx.body.phone);
      if (!number) throw new HttpError(400, 'Informe o número com o código do país e o DDD.');
      const text = String(ctx.body.text || '').trim().slice(0, 4000) || 'Mensagem de teste do WhatsApp da Fision ✅';
      await evo.sendText(a.instance, number, text).catch((e) => dropped(a, e));
      await log(ctx, 'testou_whatsapp_fision', `…${number.slice(-4)}`);
      return { ok: true };
    });
    // ---- Recebimento de mensagens: diagnóstico e conserto do aviso (webhook) sem ler o QR Code de novo ----
    adminRoute('GET', '/api/admin/whatsapp/webhook', async () => {
      const a = await account();
      const out = { last_hook_at: a?.last_hook_at || null, last_hook_event: a?.last_hook_event || null, last_bad_hook_at: a?.last_bad_hook_at || null, expected_host: new URL(APP_URL).host, check: null };
      if (!a?.instance || !evo.enabled()) return out;
      try {
        const w = await evo.findWebhook(a.instance);
        if (!w) { out.check = { unsupported: true }; return out; } // o servidor não deixa consultar o aviso (rota inexistente)
        let host = null; try { host = w?.url ? new URL(w.url).host : null; } catch { host = null; }
        const evs = (w?.events || []).map((e) => e.toUpperCase().replace(/\./g, '_'));
        out.check = { found: !!w?.url, enabled: !!w?.enabled, host, right_address: !!w?.url && w.url.startsWith(hookBase()),
          messages: !evs.length || evs.includes('MESSAGES_UPSERT'), events: evs };
      } catch (e) { out.check = { error: e.message }; }
      return out;
    });
    adminRoute('POST', '/api/admin/whatsapp/webhook/fix', async (ctx) => {
      const a = await account();
      if (!a?.instance) throw new HttpError(400, 'Conecte o WhatsApp da Fision primeiro.');
      const secret = crypto.randomBytes(24).toString('base64url');
      try { await evo.setWebhook(a.instance, hookBase() + secret); }
      catch (e) { throw new HttpError(502, e.upstream ? `O servidor da Evolution recusou a configuração do aviso (código ${e.upstream}${e.detail ? `: ${e.detail}` : ''}).` : e.message); }
      await sql.unsafe('UPDATE saas.platform_whatsapp SET hook_hash=$1, updated_at=now() WHERE id=1', [sha(secret)]);
      await log(ctx, 'reconfigurou_aviso_whatsapp_fision', a.instance);
      return { ok: true };
    });
    // Configuração à mão, direto na Evolution (quando o servidor na frente dela recusa o webhook/set):
    // gera um código novo e mostra o endereço completo uma vez. O código anterior deixa de valer.
    adminRoute('POST', '/api/admin/whatsapp/webhook/manual', async (ctx) => {
      const a = await account();
      if (!a?.instance) throw new HttpError(400, 'Conecte o WhatsApp da Fision primeiro.');
      const secret = crypto.randomBytes(24).toString('base64url');
      await sql.unsafe('UPDATE saas.platform_whatsapp SET hook_hash=$1, updated_at=now() WHERE id=1', [sha(secret)]);
      await log(ctx, 'gerou_endereco_aviso_whatsapp_fision', a.instance);
      return { instance: a.instance, url: hookBase() + secret, events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'] };
    });
    // ---- Conversas do WhatsApp (CRM). Rotas fora da lista de permissões: só administrador com acesso total ----
    const CHAT_ST = ['aberto', 'respondido', 'resolvido'];
    const chatView = (c) => ({ id: c.id, name: c.name || null, phone: c.phone || null, jid: c.jid, clinic_id: c.clinic_id, clinic_name: c.clinic_name || null,
      status: c.status, unread: c.unread, preview: c.preview, last_message_at: c.last_message_at, created_at: c.created_at });
    const chatMsg = (m) => ({ id: m.id, direction: m.direction, author_name: m.author_name, body: m.body, created_at: m.created_at });
    const getChat = async (id) => {
      const c = Number.isInteger(Number(id)) ? (await sql.unsafe('SELECT w.*, c.name clinic_name FROM saas.wa_chats w LEFT JOIN saas.clinics c ON c.id=w.clinic_id WHERE w.id=$1', [Number(id)]))[0] : null;
      if (!c) throw new HttpError(404, 'Conversa não encontrada');
      return c;
    };
    const sendTo = async (c, text, ctx) => {
      const a = await account();
      if (!connected(a)) throw new HttpError(409, a?.state === 'caiu' ? DROPPED_MSG : 'O WhatsApp da Fision está desconectado. Abra "WhatsApp da Fision" e clique em "Conectar o número da Fision" para ler o QR Code.');
      const r = await evo.sendText(a.instance, c.phone || c.jid, text).catch((e) => dropped(a, e));
      const author = ctx.admin.name || 'Equipe Fision';
      const rec = await recordMessage({ number: c.phone, jids: c.phone ? [] : [c.jid], waId: r.id, body: text, who: 'equipe', author });
      // o eco do WhatsApp pode ter chegado antes (gravado como "celular"): corrige o autor
      if (!rec && r.id) await sql.unsafe("UPDATE saas.wa_chat_messages SET author_name=$2 WHERE wa_id=$1", [r.id, author]);
      return rec?.message || (r.id ? (await sql.unsafe('SELECT * FROM saas.wa_chat_messages WHERE wa_id=$1', [r.id]))[0] : null);
    };
    adminRoute('GET', '/api/admin/wa-chats', async () => {
      const a = await account();
      const rows = await sql.unsafe(`SELECT w.*, c.name clinic_name FROM saas.wa_chats w LEFT JOIN saas.clinics c ON c.id=w.clinic_id
        WHERE w.last_in_at IS NOT NULL ORDER BY (w.status='resolvido'), w.last_message_at DESC LIMIT 300`);
      const count = (await sql.unsafe('SELECT status, COUNT(*)::int n, COALESCE(SUM(unread),0)::int u FROM saas.wa_chats WHERE last_in_at IS NOT NULL GROUP BY status'))
        .reduce((o, r) => { o[r.status] = r.n; o.unread += r.u; return o; }, { aberto: 0, respondido: 0, resolvido: 0, unread: 0 });
      return { connected: connected(a), phone: a?.phone || null, count, chats: rows.map(chatView) };
    });
    adminRoute('GET', '/api/admin/wa-chats/:id', async (ctx) => {
      const c = await getChat(ctx.params.id);
      const after = Number(ctx.query.get('after')) || 0;
      const msgs = await sql.unsafe('SELECT * FROM (SELECT * FROM saas.wa_chat_messages WHERE chat_id=$1 AND id>$2 ORDER BY id DESC LIMIT 500) x ORDER BY id', [c.id, after]);
      if (c.unread) await sql.unsafe('UPDATE saas.wa_chats SET unread=0 WHERE id=$1', [c.id]);
      return { chat: chatView({ ...c, unread: 0 }), messages: msgs.map(chatMsg) };
    });
    adminRoute('POST', '/api/admin/wa-chats/:id/messages', async (ctx) => {
      const c = await getChat(ctx.params.id);
      const text = String(ctx.body?.body ?? '').replace(/\r\n/g, '\n').trim();
      if (!text) throw new HttpError(400, 'Escreva a mensagem');
      if (text.length > 4000) throw new HttpError(400, 'A mensagem pode ter até 4000 caracteres');
      const m = await sendTo(c, text, ctx);
      await sql.unsafe('UPDATE saas.wa_chats SET status=$2, unread=0 WHERE id=$1', [c.id, ctx.body?.resolve ? 'resolvido' : 'respondido']);
      await log(ctx, 'respondeu_whatsapp', c.phone ? `…${c.phone.slice(-4)}` : `#${c.id}`);
      return m ? chatMsg(m) : { ok: true };
    });
    adminRoute('PUT', '/api/admin/wa-chats/:id', async (ctx) => {
      const c = await getChat(ctx.params.id);
      const st = String(ctx.body?.status || '');
      if (!CHAT_ST.includes(st)) throw new HttpError(400, 'Situação inválida');
      await sql.unsafe('UPDATE saas.wa_chats SET status=$2 WHERE id=$1', [c.id, st]);
      await log(ctx, 'alterou_conversa_whatsapp', `#${c.id}`, { situacao: st });
      return { ok: true };
    });
    // nova conversa: manda a primeira mensagem para um número
    adminRoute('POST', '/api/admin/wa-chats', async (ctx) => {
      const number = waNumber(ctx.body?.phone);
      if (!number) throw new HttpError(400, 'Informe o número com o DDD (e o código do país, se não for do Brasil)');
      const text = String(ctx.body?.body ?? '').replace(/\r\n/g, '\n').trim();
      if (!text) throw new HttpError(400, 'Escreva a mensagem');
      if (text.length > 4000) throw new HttpError(400, 'A mensagem pode ter até 4000 caracteres');
      const key = phoneKey(number);
      await sql.unsafe(`INSERT INTO saas.wa_chats(chat_key, jid, phone) VALUES ($1,$2,$3) ON CONFLICT (chat_key) DO NOTHING`, [key, `${number}@s.whatsapp.net`, number]);
      const c = (await sql.unsafe('SELECT * FROM saas.wa_chats WHERE chat_key=$1', [key]))[0];
      await sendTo(c, text, ctx);
      // aparece na lista mesmo antes da resposta
      await sql.unsafe("UPDATE saas.wa_chats SET last_in_at=COALESCE(last_in_at, now()), status='respondido', unread=0 WHERE id=$1", [c.id]);
      await log(ctx, 'iniciou_conversa_whatsapp', `…${number.slice(-4)}`);
      return { id: c.id };
    });
    adminRoute('GET', '/api/admin/whatsapp/contacts', async () => {
      const rows = await sql.unsafe('SELECT w.*, c.name clinic_name FROM saas.user_whatsapp w JOIN saas.clinics c ON c.id=w.clinic_id WHERE w.phone IS NOT NULL ORDER BY w.updated_at DESC LIMIT 1000');
      return rows.map((r) => ({ clinic_name: r.clinic_name, name: r.name, phone: r.phone, marketing: r.marketing, marketing_at: r.marketing_at, marketing_revoked_at: r.marketing_revoked_at, source: r.marketing_source, agenda: r.agenda }));
    });
    // campanhas
    const camp = (b) => {
      const name = String(b.name ?? '').trim().slice(0, 120);
      const text = String(b.text ?? '').replace(/\r\n/g, '\n').trim();
      if (!name) throw new HttpError(400, 'Dê um nome para a campanha');
      if (!text) throw new HttpError(400, 'Escreva a mensagem');
      if (text.length > MAX_TEXT) throw new HttpError(400, `A mensagem pode ter até ${MAX_TEXT} caracteres`);
      if (!AUDIENCES[b.audience]) throw new HttpError(400, 'Escolha para quem enviar');
      const mediaId = b.media_id ? Number(b.media_id) : null;
      const mode = mediaId ? (b.media_mode === 'arquivo' ? 'arquivo' : 'link') : null;
      return { name, text, audience: b.audience, mediaId, mode };
    };
    const checkMedia = async (v) => {
      if (!v.mediaId) return;
      const m = await waMedia.byId(v.mediaId);
      if (!m || !m.ready) throw new HttpError(400, 'O arquivo anexado não foi encontrado. Envie de novo.');
    };
    adminRoute('POST', '/api/admin/whatsapp/campaigns', async (ctx) => {
      const v = camp(ctx.body); await checkMedia(v);
      const [c] = await sql.unsafe('INSERT INTO saas.wa_campaigns(name, text, audience, created_by, media_id, media_mode) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [v.name, v.text, v.audience, ctx.admin.name, v.mediaId, v.mode]);
      await log(ctx, 'criou_campanha_whatsapp', c.name);
      return c;
    });
    const draft = async (id) => {
      const c = (await sql.unsafe('SELECT * FROM saas.wa_campaigns WHERE id=$1', [Number(id) || 0]))[0];
      if (!c) throw new HttpError(404, 'Campanha não encontrada');
      return c;
    };
    adminRoute('PUT', '/api/admin/whatsapp/campaigns/:id', async (ctx) => {
      const c = await draft(ctx.params.id);
      if (c.status !== 'rascunho') throw new HttpError(400, 'Só dá para editar campanhas que ainda não foram enviadas');
      const v = camp(ctx.body); await checkMedia(v);
      await sql.unsafe('UPDATE saas.wa_campaigns SET name=$2, text=$3, audience=$4, media_id=$5, media_mode=$6 WHERE id=$1', [c.id, v.name, v.text, v.audience, v.mediaId, v.mode]);
      return { ok: true };
    });
    adminRoute('DELETE', '/api/admin/whatsapp/campaigns/:id', async (ctx) => {
      const c = await draft(ctx.params.id);
      if (c.status === 'enviando') throw new HttpError(400, 'Pause a campanha antes de excluir');
      await sql.unsafe('DELETE FROM saas.wa_campaigns WHERE id=$1', [c.id]);
      await log(ctx, 'excluiu_campanha_whatsapp', c.name);
      return { ok: true };
    });
    adminRoute('GET', '/api/admin/whatsapp/campaigns/:id/preview', async (ctx) => {
      const c = await draft(ctx.params.id);
      const list = await audience(c.audience);
      const att = c.media_mode === 'arquivo' ? { link: '' } : await campaignMedia({ ...c, media_mode: 'link' });
      const m = c.media_id ? await waMedia.byId(c.media_id) : null;
      return { total: list.length, media: m ? { name: m.name, mode: c.media_mode } : null,
        sample: list[0] ? fill(c.text, { nome: String(list[0].name || '').split(' ')[0], clinica: list[0].clinic_name, link: `${APP_URL}/app` }) + att.link + OPTOUT : null };
    });
    // inicia ou continua o envio (a tela chama de novo até terminar; o cron também continua)
    adminRoute('POST', '/api/admin/whatsapp/campaigns/:id/send', async (ctx) => {
      const c = await draft(ctx.params.id);
      const a = await account();
      if (!connected(a)) throw new HttpError(400, 'Conecte o WhatsApp da Fision primeiro.');
      if (c.status === 'enviada') return { done: true, sent: c.sent, failed: c.failed, total: c.total };
      if (c.status !== 'enviando') {
        const total = (await audience(c.audience)).length;
        if (!total) throw new HttpError(400, 'Ninguém neste público aceitou receber mensagens da Fision pelo WhatsApp.');
        await sql.unsafe("UPDATE saas.wa_campaigns SET status='enviando', total=$2, started_at=COALESCE(started_at, now()) WHERE id=$1", [c.id, total]);
        await log(ctx, 'enviou_campanha_whatsapp', c.name, { destinatarios: total });
      }
      const r = await sendCampaign(a, { ...c, status: 'enviando' }, { deadlineMs: 18000 });
      const now2 = await draft(c.id);
      return { done: r.done, sent: now2.sent, failed: now2.failed, total: now2.total };
    });
    adminRoute('POST', '/api/admin/whatsapp/campaigns/:id/pause', async (ctx) => {
      const c = await draft(ctx.params.id);
      if (c.status === 'enviando') await sql.unsafe("UPDATE saas.wa_campaigns SET status='pausada' WHERE id=$1", [c.id]);
      await log(ctx, 'pausou_campanha_whatsapp', c.name);
      return { ok: true };
    });
  }

  return { onSignup, sweep, registerWebhook, registerClinic, registerAdmin, waNumber };
};
