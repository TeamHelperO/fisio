'use strict';
// Cliente mínimo da Evolution API (WhatsApp), via REST — sem SDK.
// O servidor da Evolution e a chave global ficam na área administrativa (EVOLUTION_URL / EVOLUTION_API_KEY);
// cada clínica tem a sua própria "instância" (o WhatsApp dela, conectado pelo QR Code).
const { HttpError } = require('./http');
const config = require('./config');

const EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];
const enabled = () => !!(config.get('EVOLUTION_URL') && config.get('EVOLUTION_API_KEY'));
const base = () => config.get('EVOLUTION_URL').replace(/\/+$/, '');

// motivo legível para falhas de rede (o servidor da plataforma não alcançou o endereço da Evolution)
function netReason(code) {
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'o endereço não existe (domínio não encontrado). Confira o EVOLUTION_URL no painel administrativo.';
  if (code === 'ECONNREFUSED') return 'o servidor recusou a conexão (a Evolution está desligada ou a porta está errada).';
  if (code === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return 'o servidor não respondeu (firewall bloqueando a porta ou endereço só acessível na rede local).';
  if (/CERT|SSL|TLS|SELF_SIGNED/i.test(code)) return 'o certificado HTTPS do servidor é inválido. Use um certificado válido (ex.: Let\'s Encrypt).';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return 'a conexão foi interrompida (confira se o endereço usa http ou https corretamente).';
  return `falha de rede (${code || 'desconhecida'}). Confira o EVOLUTION_URL no painel administrativo.`;
}

async function call(method, path, body, { quiet = false, timeoutMs = 15000 } = {}) {
  if (!enabled()) throw new HttpError(503, 'O WhatsApp ainda não foi configurado na plataforma.');
  let res;
  try {
    res = await fetch(base() + path, {
      method, headers: { apikey: config.get('EVOLUTION_API_KEY'), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const code = e.cause?.code || e.name || '';
    console.error('Evolution', method, path, e.message, code, e.cause?.message || '');
    throw new HttpError(502, `Não foi possível falar com o servidor do WhatsApp: ${netReason(code)}`);
  }
  const raw = await res.text().catch(() => '');
  let data = {}; try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (!res.ok) {
    if (!quiet) console.error('Evolution', method, path, res.status, JSON.stringify(data.response?.message || data.message || data.error || '').slice(0, 300));
    const err = new HttpError(502, 'O servidor do WhatsApp recusou o pedido. Tente novamente em instantes.');
    err.upstream = res.status;
    const msg = data.response?.message || data.message || data.error;
    err.detail = (msg && JSON.stringify(msg) !== '""' ? JSON.stringify(msg) : raw.replace(/\s+/g, ' ').trim()).slice(0, 300);
    throw err;
  }
  return data;
}

const enc = encodeURIComponent;
const webhookBody = (url) => ({ enabled: true, url, byEvents: false, base64: false, events: EVENTS });

module.exports = {
  enabled,
  // cria a instância já com o webhook; se o nome já existir, só reconfigura o webhook
  // Versões da Evolution aceitam formatos diferentes: tenta do mais completo ao mais simples
  // (o aviso/webhook é configurado de novo logo depois, em uma chamada separada).
  async createInstance(name, webhookUrl) {
    const bodies = [
      { instanceName: name, qrcode: true, integration: 'WHATSAPP-BAILEYS', webhook: webhookBody(webhookUrl) },
      { instanceName: name, qrcode: true, integration: 'WHATSAPP-BAILEYS' },
      { instanceName: name, qrcode: true },
    ];
    let last = null;
    for (const body of bodies) {
      try { await call('POST', '/instance/create', body, { quiet: true }); last = null; break; } catch (e) {
        if (e.upstream === 403 || e.upstream === 409) { last = null; break; } // nome já em uso (instância criada antes)
        last = e;
        console.error('Evolution POST /instance/create', name, Object.keys(body).join(','), e.upstream || '', e.detail || e.message);
        if (e.upstream !== 400) break; // só o 400 (formato) vale tentar de novo
      }
    }
    if (last) throw last;
    // aviso (webhook): formato da v2 e, se recusado, o da v1
    try { await call('POST', `/webhook/set/${enc(name)}`, { webhook: webhookBody(webhookUrl) }, { quiet: true }); }
    catch { await call('POST', `/webhook/set/${enc(name)}`, { url: webhookUrl, enabled: true, webhook_by_events: false, events: EVENTS }).catch(() => {}); }
  },
  // (re)configura só o aviso (webhook) de uma instância já existente, sem mexer na conexão
  // Se as duas tentativas falharem, o erro traz o motivo de cada uma (formato v2 e v1).
  async setWebhook(name, webhookUrl) {
    let first;
    try { await call('POST', `/webhook/set/${enc(name)}`, { webhook: webhookBody(webhookUrl) }, { quiet: true }); return; } catch (e) { first = e; }
    try { await call('POST', `/webhook/set/${enc(name)}`, { url: webhookUrl, enabled: true, webhook_by_events: false, events: EVENTS }, { quiet: true }); }
    catch (e) {
      const why = (x) => `${x.upstream || 'erro'}${x.detail ? ` ${String(x.detail).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)}` : ''}`;
      console.error('Evolution POST /webhook/set', name, 'v2:', why(first), '| v1:', why(e));
      if (first.upstream) { e.upstream = first.upstream; e.detail = `formato v2: ${why(first)}; formato v1: ${why(e)}`; }
      throw e;
    }
  },
  // aviso (webhook) configurado hoje na Evolution: { enabled, url, events }; null se o servidor não tem a rota de consulta
  async findWebhook(name) {
    const r = await call('GET', `/webhook/find/${enc(name)}`, null, { quiet: true }).catch((e) => { if (e.upstream === 404) return undefined; throw e; });
    if (r === undefined) return null;
    const w = r?.webhook || r || {};
    return { enabled: w.enabled !== false && !!w.url, url: w.url || null, events: [].concat(w.events || []).map(String) };
  },
  // QR Code para escanear (data:image/png;base64,...) — enquanto a instância não estiver conectada
  async connect(name) {
    const r = await call('GET', `/instance/connect/${enc(name)}`);
    const qr = r.base64 || r.qrcode?.base64 || null;
    return { qr: qr && !qr.startsWith('data:') ? `data:image/png;base64,${qr}` : qr, pairingCode: r.pairingCode || null };
  },
  // 'open' (conectado), 'connecting' (aguardando o QR) ou 'close'
  async state(name) {
    try {
      const r = await call('GET', `/instance/connectionState/${enc(name)}`, null, { quiet: true });
      return r.instance?.state || r.state || 'close';
    } catch (e) { if (e.upstream === 404) return 'close'; throw e; }
  },
  // número conectado (só os dígitos)
  async owner(name) {
    const r = await call('GET', `/instance/fetchInstances?instanceName=${enc(name)}`, null, { quiet: true }).catch(() => null);
    const it = Array.isArray(r) ? r[0] : r;
    const jid = it?.ownerJid || it?.instance?.owner || it?.owner || it?.number || '';
    const d = String(jid).split('@')[0].replace(/\D/g, '');
    return d || null;
  },
  // foto de perfil do número conectado, baixada pelo servidor e devolvida como data: URL (só de servidores do WhatsApp)
  async profilePhoto(name, number) {
    let url = null;
    const r = await call('GET', `/instance/fetchInstances?instanceName=${enc(name)}`, null, { quiet: true }).catch(() => null);
    const it = Array.isArray(r) ? r[0] : r;
    url = it?.profilePicUrl || it?.instance?.profilePictureUrl || null;
    if (!url && number) {
      const p = await call('POST', `/chat/fetchProfilePictureUrl/${enc(name)}`, { number }, { quiet: true }).catch(() => null);
      url = p?.profilePictureUrl || null;
    }
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || !/(^|\.)(whatsapp\.net|fbcdn\.net)$/.test(u.hostname)) return null;
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(8000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type.split(';')[0])) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length && buf.length < 400 * 1024 ? `data:${type.split(';')[0]};base64,${buf.toString('base64')}` : null;
    } catch { return null; }
  },
  async remove(name) {
    await call('DELETE', `/instance/logout/${enc(name)}`, null, { quiet: true }).catch(() => {});
    await call('DELETE', `/instance/delete/${enc(name)}`, null, { quiet: true }).catch(() => {});
  },
  // envia vídeo, imagem ou documento (base64) com legenda. Depende da rota /message/sendMedia no servidor.
  async sendMedia(name, number, { mediatype, mimetype, fileName, caption, media }, { timeoutMs = 60000 } = {}) {
    const r = await call('POST', `/message/sendMedia/${enc(name)}`, { number, mediatype, mimetype, fileName, caption, media }, { timeoutMs, quiet: true });
    return { jid: r.key?.remoteJid || null, id: r.key?.id || null };
  },
  // o servidor libera o envio de arquivos? true: a rota existe (corpo vazio é recusado por validação, nada é enviado);
  // false: o servidor responde 404 (rota bloqueada); null: não deu para saber (sem conexão, chave recusada…)
  async mediaSupported(name) {
    try { await call('POST', `/message/sendMedia/${enc(name)}`, {}, { quiet: true, timeoutMs: 10000 }); return true; }
    catch (e) { if (e.upstream === 404) return false; if ([400, 422].includes(e.upstream)) return true; return null; }
  },
  // envia texto; devolve o "jid" de destino informado pelo WhatsApp (usado para reconhecer a resposta)
  async sendText(name, number, text, { timeoutMs } = {}) {
    const r = await call('POST', `/message/sendText/${enc(name)}`, { number, text }, timeoutMs ? { timeoutMs } : {});
    return { jid: r.key?.remoteJid || null, id: r.key?.id || null };
  },
};
