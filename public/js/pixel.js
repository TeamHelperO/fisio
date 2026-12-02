// Pixel do Meta (Facebook/Instagram Ads). O ID vem do painel administrativo (/api/public/plan).
// Só carrega depois que o visitante aceita os cookies de marketing (LGPD) e nunca envia dados de pacientes:
// dentro do sistema, só eventos de conversão (cadastro, início do teste e assinatura), sem PageView das telas clínicas.
// Uso: window.fisionPixel.track('Lead', { content_name: 'lp-trafego' })
(function () {
  var KEY = 'fision_cookies'; // 'sim' | 'nao'
  var queue = []; var ready = false; var pixelId = null; var price = null;
  // value: 'plano' é trocado pelo preço da assinatura configurado no painel
  var fix = function (p) { var o = {}; for (var k in (p || {})) o[k] = p[k]; if (o.value === 'plano') o.value = price || 0; if (o.predicted_ltv === 'plano') o.predicted_ltv = (price || 0) * 12; return o; };
  var store = {
    get: function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* navegação privada */ } },
  };
  var script = document.currentScript;
  var pageView = !script || script.getAttribute('data-pageview') !== 'off';

  function load() {
    if (ready || !pixelId) return;
    ready = true;
    /* carregador oficial do Meta, sem script inline (a política de segurança do site não permite) */
    var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!window._fbq) window._fbq = n;
    n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
    var s = document.createElement('script'); s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(s);
    window.fbq('init', pixelId);
    if (pageView) window.fbq('track', 'PageView');
    queue.forEach(function (e) { window.fbq('track', e[0], fix(e[1]), e[2] || {}); });
    queue = [];
  }

  function banner() {
    if (document.querySelector('.cookie-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'cookie-bar'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Cookies');
    var p = document.createElement('p');
    p.append('Usamos cookies para medir o alcance dos nossos anúncios. Nenhum dado de pacientes é compartilhado. ');
    var a = document.createElement('a'); a.href = '/privacidade.html'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Saiba mais';
    p.append(a);
    var no = document.createElement('button'); no.type = 'button'; no.className = 'cookie-no'; no.textContent = 'Recusar';
    var yes = document.createElement('button'); yes.type = 'button'; yes.className = 'cookie-yes'; yes.textContent = 'Aceitar';
    no.onclick = function () { store.set('nao'); bar.remove(); };
    yes.onclick = function () { store.set('sim'); bar.remove(); load(); };
    var act = document.createElement('div'); act.className = 'cookie-actions'; act.append(no, yes);
    bar.append(p, act);
    document.body.appendChild(bar);
  }

  window.fisionPixel = {
    track: function (name, params, opts) {
      if (ready && window.fbq) window.fbq('track', name, fix(params), opts || {});
      else if (store.get() !== 'nao') queue.push([name, params, opts]);
    },
  };

  fetch('/api/public/plan').then(function (r) { return r.json(); }).then(function (p) {
    price = Number(p && p.price) || null;
    pixelId = p && /^\d{10,20}$/.test(String(p.meta_pixel_id || '')) ? String(p.meta_pixel_id) : null;
    if (!pixelId) return;
    var c = store.get();
    if (c === 'sim') load();
    else if (c !== 'nao') {
      if (document.body) banner(); else document.addEventListener('DOMContentLoaded', banner);
    }
  }).catch(function () { /* sem pixel */ });
})();
