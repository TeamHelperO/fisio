'use strict';
// Chat de suporte: a clínica abre uma conversa (assunto + primeira mensagem) pela bolinha "Suporte" do sistema
// e a equipe da Fision responde pelo /admin → Suporte. Sem WebSocket: as telas consultam as novidades de tempos em tempos.
// Situações: aberto (aguarda o suporte) · respondido (aguarda o cliente) · resolvido.
// Não é lugar para dados de pacientes: a tela avisa, e o administrador da plataforma não acessa prontuários.
const { sql, currentSql } = require('./core');
const { HttpError } = require('./http');

const SUBJECTS = ['Dúvida sobre como usar', 'Assinatura e pagamento', 'Problema ou erro no sistema', 'Agenda e WhatsApp', 'Documentos e prontuário', 'Sugestão de melhoria', 'Opinião sobre a Fision', 'Outro assunto'];
const STATUS = ['aberto', 'respondido', 'resolvido'];
const MAX_BODY = 4000;
const text = (v, label) => {
  const s = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (!s) throw new HttpError(400, `Escreva ${label}`);
  if (s.length > MAX_BODY) throw new HttpError(400, `A mensagem pode ter até ${MAX_BODY} caracteres`);
  return s;
};
const msgView = (m) => ({ id: m.id, author: m.author, author_name: m.author_name, body: m.body, created_at: m.created_at });
const ticketView = (t) => ({ id: t.id, subject: t.subject, status: t.status, created_at: t.created_at, last_message_at: t.last_message_at, unread: t.unread_user, preview: t.preview || null });

function registerClinic({ route }) {
  const db = () => currentSql();
  // limite simples contra abuso: 40 mensagens do cliente a cada 10 minutos por clínica
  async function checkFlood(clinicId) {
    const n = (await db().unsafe(`SELECT COUNT(*)::int n FROM saas.support_messages m JOIN saas.support_tickets t ON t.id=m.ticket_id
      WHERE t.clinic_id=$1 AND m.author='cliente' AND m.created_at > now() - interval '10 minutes'`, [clinicId]))[0].n;
    if (n >= 40) throw new HttpError(429, 'Muitas mensagens em pouco tempo. Aguarde alguns minutos.');
  }
  async function own(ctx) {
    const id = Number(ctx.params.id);
    const t = Number.isInteger(id) ? (await db().unsafe('SELECT * FROM saas.support_tickets WHERE id=$1 AND clinic_id=$2 AND user_id=$3', [id, ctx.clinic.id, ctx.user.id]))[0] : null;
    if (!t) throw new HttpError(404, 'Conversa não encontrada');
    return t;
  }
  const opts = { always: true }; // clínica em modo leitura (teste vencido) também precisa falar com o suporte

  route('GET', '/api/support/subjects', async () => SUBJECTS, opts);
  route('GET', '/api/support/unread', async (ctx) => ({
    unread: (await db().unsafe('SELECT COALESCE(SUM(unread_user),0)::int n FROM saas.support_tickets WHERE clinic_id=$1 AND user_id=$2', [ctx.clinic.id, ctx.user.id]))[0].n,
  }), opts);
  route('GET', '/api/support/tickets', async (ctx) => (await db().unsafe(`SELECT t.*, (SELECT body FROM saas.support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) preview
    FROM saas.support_tickets t WHERE t.clinic_id=$1 AND t.user_id=$2 ORDER BY t.last_message_at DESC LIMIT 50`, [ctx.clinic.id, ctx.user.id])).map(ticketView), opts);
  route('POST', '/api/support/tickets', async (ctx) => {
    const subject = String(ctx.body.subject || '').trim();
    if (!SUBJECTS.includes(subject)) throw new HttpError(400, 'Escolha o assunto');
    const body = text(ctx.body.message, 'sua mensagem');
    await checkFlood(ctx.clinic.id);
    const open = (await db().unsafe("SELECT COUNT(*)::int n FROM saas.support_tickets WHERE clinic_id=$1 AND status<>'resolvido'", [ctx.clinic.id]))[0].n;
    if (open >= 10) throw new HttpError(400, 'Sua clínica já tem 10 conversas em andamento. Continue por uma delas.');
    const [t] = await db().unsafe(`INSERT INTO saas.support_tickets(clinic_id, user_id, user_name, user_email, subject, unread_admin) VALUES ($1,$2,$3,$4,$5,1) RETURNING *`,
      [ctx.clinic.id, ctx.user.id, ctx.user.name || null, ctx.user.email || null, subject]);
    await db().unsafe("INSERT INTO saas.support_messages(ticket_id, author, author_name, body) VALUES ($1,'cliente',$2,$3)", [t.id, ctx.user.name || null, body]);
    return ticketView(t);
  }, opts);
  route('GET', '/api/support/tickets/:id', async (ctx) => {
    const t = await own(ctx);
    const after = Number(ctx.query.get('after')) || 0;
    const msgs = await db().unsafe('SELECT * FROM saas.support_messages WHERE ticket_id=$1 AND id>$2 ORDER BY id LIMIT 500', [t.id, after]);
    if (t.unread_user) await db().unsafe('UPDATE saas.support_tickets SET unread_user=0 WHERE id=$1', [t.id]);
    return { ticket: ticketView({ ...t, unread_user: 0 }), messages: msgs.map(msgView) };
  }, opts);
  route('POST', '/api/support/tickets/:id/messages', async (ctx) => {
    const t = await own(ctx);
    const body = text(ctx.body.body, 'sua mensagem');
    await checkFlood(ctx.clinic.id);
    const [m] = await db().unsafe("INSERT INTO saas.support_messages(ticket_id, author, author_name, body) VALUES ($1,'cliente',$2,$3) RETURNING *", [t.id, ctx.user.name || null, body]);
    // o cliente escreveu de novo: volta para a fila do suporte (reabre se estava resolvido)
    await db().unsafe("UPDATE saas.support_tickets SET status='aberto', unread_admin=unread_admin+1, last_message_at=now(), updated_at=now(), closed_at=NULL WHERE id=$1", [t.id]);
    return msgView(m);
  }, opts);
}

// abre uma conversa em nome do usuário logado (usado pela opinião enviada a partir dos e-mails)
async function openTicket(ctx, subject, message) {
  const db = currentSql();
  const [t] = await db.unsafe('INSERT INTO saas.support_tickets(clinic_id, user_id, user_name, user_email, subject, unread_admin) VALUES ($1,$2,$3,$4,$5,1) RETURNING *',
    [ctx.clinic.id, ctx.user.id, ctx.user.name || null, ctx.user.email || null, subject]);
  await db.unsafe("INSERT INTO saas.support_messages(ticket_id, author, author_name, body) VALUES ($1,'cliente',$2,$3)", [t.id, ctx.user.name || null, String(message).slice(0, MAX_BODY)]);
  return t;
}

function registerAdmin({ adminRoute, log }) {
  const full = async (id) => (await sql.unsafe(`SELECT t.*, c.name clinic_name, c.owner_email,
      (SELECT body FROM saas.support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) preview,
      (SELECT COUNT(*)::int FROM saas.support_messages m WHERE m.ticket_id=t.id) messages
    FROM saas.support_tickets t LEFT JOIN saas.clinics c ON c.id=t.clinic_id WHERE t.id=$1`, [id]))[0];
  const view = (t) => ({ id: t.id, clinic_id: t.clinic_id, clinic_name: t.clinic_name, owner_email: t.owner_email, user_name: t.user_name, user_email: t.user_email,
    subject: t.subject, status: t.status, created_at: t.created_at, last_message_at: t.last_message_at, closed_at: t.closed_at, unread: t.unread_admin, preview: t.preview, messages: t.messages });

  adminRoute('GET', '/api/admin/support', async (ctx) => {
    const st = ctx.query.get('status');
    const rows = await sql.unsafe(`SELECT t.*, c.name clinic_name, c.owner_email,
        (SELECT body FROM saas.support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) preview,
        (SELECT COUNT(*)::int FROM saas.support_messages m WHERE m.ticket_id=t.id) messages
      FROM saas.support_tickets t LEFT JOIN saas.clinics c ON c.id=t.clinic_id
      ${STATUS.includes(st) ? 'WHERE t.status=$1' : ''} ORDER BY (t.status='resolvido'), t.last_message_at DESC LIMIT 300`, STATUS.includes(st) ? [st] : []);
    const count = (await sql.unsafe("SELECT status, COUNT(*)::int n, COALESCE(SUM(unread_admin),0)::int u FROM saas.support_tickets GROUP BY status"))
      .reduce((a, r) => { a[r.status] = r.n; a.unread += r.u; return a; }, { aberto: 0, respondido: 0, resolvido: 0, unread: 0 });
    return { subjects: SUBJECTS, count, tickets: rows.map(view) };
  });
  // filtros: de / ate (AAAA-MM-DD, horário de Brasília, dias inteiros) e tipo
  adminRoute('GET', '/api/admin/feedback', async (ctx) => {
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
    const de = day(ctx.query.get('de')); const ate = day(ctx.query.get('ate'));
    const tipo = String(ctx.query.get('tipo') || '');
    const where = []; const args = [];
    if (de) { args.push(de); where.push(`f.created_at >= ($${args.length}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'`); }
    if (ate) { args.push(ate); where.push(`f.created_at < (($${args.length}::date) + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`); }
    if (/^[a-z_]{1,20}$/.test(tipo)) { args.push(tipo); where.push(`f.kind = $${args.length}`); }
    const rows = await sql.unsafe(`SELECT f.*, c.name clinic_name FROM saas.feedback f LEFT JOIN saas.clinics c ON c.id=f.clinic_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY f.created_at DESC LIMIT 5000`, args);
    const nps = rows.filter((r) => r.kind === 'nps').map((r) => Number(r.score));
    const npsScore = nps.length ? Math.round(((nps.filter((n) => n >= 9).length - nps.filter((n) => n <= 6).length) / nps.length) * 100) : null;
    return { nps: npsScore, nps_answers: nps.length, items: rows.map((r) => ({ id: r.id, clinic_name: r.clinic_name, user_name: r.user_name, kind: r.kind, score: r.score, comment: r.comment, created_at: r.created_at })) };
  });
  // não lidas no menu: chat do sistema + WhatsApp (o WhatsApp só conta para administrador com acesso total)
  adminRoute('GET', '/api/admin/support/unread', async (ctx) => {
    const sys = (await sql.unsafe('SELECT COALESCE(SUM(unread_admin),0)::int n FROM saas.support_tickets'))[0].n;
    const wa = ctx.admin.full ? (await sql.unsafe('SELECT COALESCE(SUM(unread),0)::int n FROM saas.wa_chats WHERE last_in_at IS NOT NULL'))[0].n : 0;
    return { unread: sys + wa, system: sys, whatsapp: wa };
  });
  adminRoute('GET', '/api/admin/support/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const t = Number.isInteger(id) ? await full(id) : null;
    if (!t) throw new HttpError(404, 'Conversa não encontrada');
    const after = Number(ctx.query.get('after')) || 0;
    const msgs = await sql.unsafe('SELECT * FROM saas.support_messages WHERE ticket_id=$1 AND id>$2 ORDER BY id LIMIT 1000', [id, after]);
    if (t.unread_admin) await sql.unsafe('UPDATE saas.support_tickets SET unread_admin=0 WHERE id=$1', [id]);
    // outras conversas da mesma clínica (histórico do cliente)
    const others = await sql.unsafe('SELECT id, subject, status, created_at FROM saas.support_tickets WHERE clinic_id=$1 AND id<>$2 ORDER BY created_at DESC LIMIT 20', [t.clinic_id, id]);
    return { ticket: view({ ...t, unread_admin: 0 }), messages: msgs.map(msgView), others };
  });
  adminRoute('POST', '/api/admin/support/:id/messages', async (ctx) => {
    const id = Number(ctx.params.id);
    const t = Number.isInteger(id) ? (await sql.unsafe('SELECT * FROM saas.support_tickets WHERE id=$1', [id]))[0] : null;
    if (!t) throw new HttpError(404, 'Conversa não encontrada');
    const body = text(ctx.body.body, 'a resposta');
    const [m] = await sql.unsafe("INSERT INTO saas.support_messages(ticket_id, author, author_name, body, admin_id) VALUES ($1,'suporte',$2,$3,$4) RETURNING *", [id, ctx.admin.name, body, ctx.admin.id]);
    const status = ctx.body.resolve ? 'resolvido' : 'respondido';
    await sql.unsafe(`UPDATE saas.support_tickets SET status=$2, unread_user=unread_user+1, unread_admin=0, last_message_at=now(), updated_at=now(),
      closed_at=CASE WHEN $2='resolvido' THEN now() ELSE NULL END WHERE id=$1`, [id, status]);
    await log(ctx, 'respondeu_suporte', `#${id}`, status === 'resolvido' ? { resolvido: true } : null);
    return msgView(m);
  });
  adminRoute('PUT', '/api/admin/support/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const st = String(ctx.body.status || '');
    if (!STATUS.includes(st)) throw new HttpError(400, 'Situação inválida');
    const r = await sql.unsafe(`UPDATE saas.support_tickets SET status=$2, updated_at=now(), closed_at=CASE WHEN $2='resolvido' THEN now() ELSE NULL END WHERE id=$1 RETURNING id`, [Number.isInteger(id) ? id : 0, st]);
    if (!r[0]) throw new HttpError(404, 'Conversa não encontrada');
    await log(ctx, 'alterou_suporte', `#${id}`, { situacao: st });
    return { ok: true };
  });
}

module.exports = { SUBJECTS, registerClinic, registerAdmin, openTicket };
