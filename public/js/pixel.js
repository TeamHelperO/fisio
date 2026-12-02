// Medição de marketing: Pixel do Meta (Facebook/Instagram Ads) e Google Analytics 4.
// Os IDs vêm do painel administrativo (/api/public/plan). Nada carrega antes de o visitante aceitar
// os cookies de marketing (LGPD), e nenhum dado de paciente é enviado: dentro do sistema, só eventos
// de conversão (cadastro, início do teste e assinatura), sem visualização das telas clínicas.
// Uso: window.fisionPixel.track('Lead', { content_name: 'lp-trafego' })  (nomes de evento do Meta)
(function () {
  var KEY = 'fision_cookies'; // 'sim' | 'nao'
  var queue = []; var ready = false; var pixelId = null; var gaId = null; var price = null;
  // value: 'plano' é trocado pelo preço da assinatura configurado no painel
  var fix = function (p) { var o = {}; for (var k in (p || {})) o[k] = p[k]; if (o.value === 'plano') o.value = price || 0; if (o.predicted_ltv === 'plano') o.predicted_ltv = (price || 0) * 12; return o; };
  var store = {
    get: function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* navegação privada */ } },
  };
  var script = document.currentScript;
  var pageView = !script || script.getAttribute('data-pageview') !== 'off';

  // eventos do Meta → eventos recomendados do Google Analytics (o ViewContent já é a própria visita)
  var GA_EVENTS = { Lead: 'generate_lead', CompleteRegistration: 'sign_up', StartTrial: 'start_trial', Purchase: 'purchase' };
  function gaSend(name, p) {
    var ev = GA_EVENTS[name];
    if (!gaId || !window.gtag || !ev) return;
    var o = { currency: p.currency || 'BRL', value: p.value || 0 };
    if (p.content_name) o.content_name = p.content_name;
    if (ev === 'sign_up') o.method = 'email';
    if (ev === 'purchase') { o.transaction_id = 'assinatura-' + Date.now(); o.items = [{ item_id: 'fision-mensal', item_name: 'Assinatura Fision', price: p.value || 0, quantity: 1 }]; }
    window.gtag('event', ev, o);
  }
  function send(name, params) {
    var p = fix(params);
    if (pixelId && window.fbq) window.fbq('track', name, p);
    gaSend(name, p);
  }

  function loadScript(src) { var s = document.createElement('script'); s.async = true; s.src = src; document.head.appendChild(s); }
  function load() {
    if (ready || (!pixelId && !gaId)) return;
    ready = true;
    if (pixelId) {
      /* carregador oficial do Meta, sem script inline (a política de segurança do site não permite) */
      var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!window._fbq) window._fbq = n;
      n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      loadScript('https://connect.facebook.net/en_US/fbevents.js');
      window.fbq('init', pixelId);
      if (pageView) window.fbq('track', 'PageView');
    }
    if (gaId) {
      /* tag do Google (gtag.js), também sem script inline */
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      loadScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(gaId));
      window.gtag('js', new Date());
      var cfg = { send_page_view: pageView };
      // dentro do sistema o endereço nunca vai com o caminho das telas (#/pacientes/…)
      if (!pageView) { cfg.page_location = location.origin + location.pathname; cfg.page_title = 'Fision'; }
      window.gtag('config', gaId, cfg);
    }
    queue.forEach(function (e) { send(e[0], e[1]); });
    queue = [];
  }

  function banner() {
    if (document.querySelector('.cookie-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'cookie-bar'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Cookies');
    var p = document.createElement('p');
    p.append('Usamos cookies para medir as visitas e o alcance dos nossos anúncios. Nenhum dado de pacientes é compartilhado. ');
    var a = document.createElement('a'); a.href = '/privacidade.html'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Saiba mais';
    p.append(a);
    var no = document.createElement('button'); no.type = 'button'; no.className = 'cookie-no'; no.textContent = 'Recusar';
    var yes = document.createElement('button'); yes.type = 'button'; yes.className = 'cookie-yes'; yes.textContent = 'Aceitar';
    no.onclick = function () { store.set('nao'); queue = []; bar.remove(); };
    yes.onclick = function () { store.set('sim'); bar.remove(); load(); };
    var act = document.createElement('div'); act.className = 'cookie-actions'; act.append(no, yes);
    bar.append(p, act);
    document.body.appendChild(bar);
  }

  window.fisionPixel = {
    track: function (name, params) {
      if (ready) send(name, params);
      else if (store.get() !== 'nao') queue.push([name, params]);
    },
  };

  fetch('/api/public/plan').then(function (r) { return r.json(); }).then(function (p) {
    price = Number(p && p.price) || null;
    pixelId = p && /^\d{10,20}$/.test(String(p.meta_pixel_id || '')) ? String(p.meta_pixel_id) : null;
    gaId = p && /^G-[A-Z0-9]{4,20}$/.test(String(p.ga_measurement_id || '')) ? String(p.ga_measurement_id) : null;
    if (!pixelId && !gaId) return;
    var c = store.get();
    if (c === 'sim') load();
    else if (c !== 'nao') {
      if (document.body) banner(); else document.addEventListener('DOMContentLoaded', banner);
    }
  }).catch(function () { /* sem medição */ });
})();
