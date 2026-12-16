// Medição de marketing: Google Tag Manager, Pixel do Meta e Google Analytics 4.
// Os IDs vêm do painel administrativo (/api/public/plan). Nada carrega antes de o visitante aceitar
// os cookies de marketing (LGPD), e nenhum dado de paciente é enviado.
//
// Nas landing pages (/ e /comece), se houver um contêiner do GTM, ele é o único canal: a jornada do lead
// vai para o dataLayer (lp_view, cta_click, price_view, faq_open) e as tags (GA4, Meta, Ads…) são montadas no GTM.
// Dentro do sistema (data-pageview="off") o GTM nunca carrega: o cadastro, o início do teste e a assinatura
// vão direto para o GA4 e o Pixel configurados no painel, sem visualização das telas clínicas.
// Uso: window.fisionPixel.track('Lead', { content_name: 'lp-trafego', cta_local: 'topo' })
(function () {
  var KEY = 'fision_cookies'; // 'sim' | 'nao'
  var queue = []; var ready = false; var pixelId = null; var gaId = null; var gtmId = null; var price = null;
  var script = document.currentScript;
  var site = !script || script.getAttribute('data-pageview') !== 'off'; // landing page (true) ou sistema (false)
  var useGtm = function () { return site && !!gtmId; };
  // value: 'plano' é trocado pelo preço da assinatura configurado no painel
  var fix = function (p) { var o = {}; for (var k in (p || {})) o[k] = p[k]; if (o.value === 'plano') o.value = price || 0; if (o.predicted_ltv === 'plano') o.predicted_ltv = (price || 0) * 12; return o; };
  // Origem e campanha (utm_*, gclid, fbclid): guardadas ao chegar e repetidas nos eventos do cadastro,
  // para o funil LP → clique → cadastro → teste aparecer por campanha mesmo depois de trocar de página.
  var UTM_KEY = 'fision_utm'; var UTM_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  (function () {
    try {
      var q = new URLSearchParams(location.search); var o = {}; var any = false;
      UTM_FIELDS.forEach(function (k) { var v = q.get(k); if (v) { o[k] = v.slice(0, 100); any = true; } });
      if (!o.utm_source && q.get('gclid')) { o.utm_source = 'google'; o.utm_medium = 'cpc'; any = true; }
      if (!o.utm_source && q.get('fbclid')) { o.utm_source = 'facebook'; o.utm_medium = 'paid_social'; any = true; }
      if (any) { o.at = Date.now(); localStorage.setItem(UTM_KEY, JSON.stringify(o)); }
    } catch (e) { /* navegação privada */ }
  })();
  function utm() {
    try { var o = JSON.parse(localStorage.getItem(UTM_KEY) || 'null'); if (!o || Date.now() - o.at > 30 * 864e5) return {}; var r = {}; UTM_FIELDS.forEach(function (k) { if (o[k]) r[k] = o[k]; }); return r; } catch (e) { return {}; }
  }
  var store = {
    get: function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* navegação privada */ } },
  };

  // cada etapa da jornada: evento padrão do Meta, evento do GA4 e evento do dataLayer (GTM)
  var EVENTS = {
    ViewContent: { fb: 'ViewContent', ga: null, dl: 'lp_view' },
    Lead: { fb: 'Lead', ga: 'generate_lead', dl: 'cta_click' },
    PriceView: { fb: null, ga: 'view_pricing', dl: 'price_view' },
    FaqOpen: { fb: null, ga: 'faq_open', dl: 'faq_open' },
    SignupView: { fb: null, ga: 'signup_view', dl: 'signup_view' },
    // funil da LP de anúncios (/comece) e do cadastro: seção vista, clique por posição, início e erros do formulário
    LpSectionView: { fb: null, ga: 'lp_section_view', dl: 'lp_section_view' },
    LpCtaClick: { fb: null, ga: 'lp_cta_click', dl: 'lp_cta_click' },
    SignupStart: { fb: null, ga: 'signup_start', dl: 'signup_start' },
    SignupError: { fb: null, ga: 'signup_error', dl: 'signup_error' },
    CompleteRegistration: { fb: 'CompleteRegistration', ga: 'sign_up', dl: 'sign_up' },
    StartTrial: { fb: 'StartTrial', ga: 'start_trial', dl: 'start_trial' },
    Purchase: { fb: 'Purchase', ga: 'purchase', dl: 'purchase' },
    // conta ativada (3 dos primeiros passos): evento personalizado no Meta, para otimizar os anúncios por quem usa
    Activate: { fbCustom: 'AtivouConta', ga: 'ativou_conta', dl: 'ativou_conta' },
    // "O que você é?" na /comece: perfil escolhido e estudante (que não cria conta; vira público para excluir nos anúncios)
    PerfilEscolhido: { fb: null, ga: 'perfil_escolhido', dl: 'perfil_escolhido' },
    Estudante: { fbCustom: 'Estudante', ga: 'perfil_estudante', dl: 'perfil_estudante' },
  };
  var MONEY = { generate_lead: 1, sign_up: 1, start_trial: 1, purchase: 1 };

  function gaSend(ev, p, opts) {
    if (!gaId || !window.gtag || !ev) return;
    var o = {};
    ['content_name', 'perfil', 'cta_local', 'cta_texto', 'pergunta', 'section_id', 'cta_position', 'field', 'error_type', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) { if (p[k]) o[k] = p[k]; });
    if (MONEY[ev]) { o.currency = p.currency || 'BRL'; o.value = p.value || 0; }
    if (ev === 'sign_up') o.method = 'email';
    if (ev === 'purchase') { o.transaction_id = (opts && opts.eventID) || ('assinatura-' + Date.now()); o.items = [{ item_id: 'fision-mensal', item_name: 'Assinatura Fision', price: p.value || 0, quantity: 1 }]; }
    window.gtag('event', ev, o);
  }
  function send(name, params, opts) {
    var e = EVENTS[name] || { fb: null, ga: null, dl: name };
    var p = fix(params);
    // origem do anúncio guardada na entrada (vale para a LP e para o cadastro em /app)
    var u = utm(); for (var uk in u) if (p[uk] === undefined) p[uk] = u[uk];
    var eventID = opts && opts.eventID ? String(opts.eventID) : null;
    if (useGtm()) {
      var d = { event: e.dl, lp: p.content_name || document.body.getAttribute('data-lp') || null };
      for (var k in p) if (k !== 'content_name') d[k] = p[k];
      if (eventID) d.event_id = eventID;
      window.dataLayer.push(d);
      return;
    }
    // eventID igual ao event_id enviado pelo servidor: o Meta conta uma vez só
    if (pixelId && window.fbq && e.fb) window.fbq('track', e.fb, p, eventID ? { eventID: eventID } : {});
    if (pixelId && window.fbq && e.fbCustom) window.fbq('trackCustom', e.fbCustom, p, eventID ? { eventID: eventID } : {});
    gaSend(e.ga, p, opts);
  }

  function loadScript(src) { var s = document.createElement('script'); s.async = true; s.src = src; document.head.appendChild(s); }
  function load() {
    if (ready || (!pixelId && !gaId && !useGtm())) return;
    ready = true;
    window.dataLayer = window.dataLayer || [];
    if (useGtm()) {
      /* carregador oficial do GTM, sem script inline (a política de segurança do site não permite) */
      window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      loadScript('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(gtmId));
    } else {
      if (pixelId) {
        /* carregador oficial do Meta */
        var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
        if (!window._fbq) window._fbq = n;
        n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
        loadScript('https://connect.facebook.net/en_US/fbevents.js');
        window.fbq('init', pixelId);
        if (site) window.fbq('track', 'PageView');
      }
      if (gaId) {
        /* tag do Google (gtag.js) */
        window.gtag = function () { window.dataLayer.push(arguments); };
        loadScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(gaId));
        window.gtag('js', new Date());
        var cfg = { send_page_view: site };
        // dentro do sistema o endereço nunca vai com o caminho das telas (#/pacientes/…)
        if (!site) { cfg.page_location = location.origin + location.pathname; cfg.page_title = 'Fision'; }
        window.gtag('config', gaId, cfg);
      }
    }
    queue.forEach(function (e) { send(e[0], e[1], e[2]); });
    queue = [];
  }

  function banner() {
    if (document.querySelector('.cookie-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'cookie-bar'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Cookies');
    var p = document.createElement('p');
    var en = /^en/.test(document.documentElement.lang); // página em inglês (/en)
    p.append(en ? 'We use cookies to measure visits and the reach of our ads. No patient data is shared. ' : 'Usamos cookies para medir as visitas e o alcance dos nossos anúncios. Nenhum dado de pacientes é compartilhado. ');
    var a = document.createElement('a'); a.href = en ? '/en/privacy.html' : '/privacidade.html'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = en ? 'Learn more' : 'Saiba mais';
    p.append(a);
    var no = document.createElement('button'); no.type = 'button'; no.className = 'cookie-no'; no.textContent = en ? 'Decline' : 'Recusar';
    var yes = document.createElement('button'); yes.type = 'button'; yes.className = 'cookie-yes'; yes.textContent = en ? 'Accept' : 'Aceitar';
    no.onclick = function () { store.set('nao'); queue = []; bar.remove(); };
    yes.onclick = function () { store.set('sim'); bar.remove(); load(); };
    var act = document.createElement('div'); act.className = 'cookie-actions'; act.append(no, yes);
    bar.append(p, act);
    document.body.appendChild(bar);
  }

  window.fisionPixel = {
    track: function (name, params, opts) {
      if (ready) send(name, params, opts);
      else if (store.get() !== 'nao') queue.push([name, params, opts]);
    },
  };

  fetch('/api/public/plan').then(function (r) { return r.json(); }).then(function (p) {
    price = Number(p && p.price) || null;
    pixelId = p && /^\d{10,20}$/.test(String(p.meta_pixel_id || '')) ? String(p.meta_pixel_id) : null;
    gaId = p && /^G-[A-Z0-9]{4,20}$/.test(String(p.ga_measurement_id || '')) ? String(p.ga_measurement_id) : null;
    gtmId = p && /^GTM-[A-Z0-9]{4,12}$/.test(String(p.gtm_container_id || '')) ? String(p.gtm_container_id) : null;
    if (!pixelId && !gaId && !useGtm()) return;
    var c = store.get();
    if (c === 'sim') load();
    else if (c !== 'nao') {
      if (document.body) banner(); else document.addEventListener('DOMContentLoaded', banner);
    }
  }).catch(function () { /* sem medição */ });
})();
