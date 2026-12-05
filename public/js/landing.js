// Landing pages da Fision: "/" (acesso do dia a dia) e "/comece" (tráfego pago).
// Também leva os links antigos do sistema (/#/...) e o app instalado para /app.
(function () {
  // convite de afiliado (/?ref=codigo): guarda o código por 90 dias para o cadastro ligar a nova conta a quem indicou
  try {
    var ref = location.search.match(/[?&]ref=([a-z0-9]{6,12})(?:&|$)/i);
    if (ref) {
      localStorage.setItem('fision_ref', JSON.stringify({ code: ref[1].toLowerCase(), at: Date.now() }));
      if (history.replaceState) history.replaceState(null, '', location.pathname + location.search.replace(/([?&])ref=[^&]*&?/i, '$1').replace(/[?&]$/, '') + location.hash);
    }
  } catch (e) { /* navegação privada */ }
  // links antigos dos e-mails (ex.: /#/redefinir-senha?t=...) e o app instalado (que abria em "/")
  var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  var toApp = function () { location.replace('/app' + (location.hash.indexOf('#/') === 0 ? location.hash : '')); };
  if (location.hash.indexOf('#/') === 0 || standalone || navigator.standalone) { toApp(); return; }
  window.addEventListener('hashchange', function () { if (location.hash.indexOf('#/') === 0) toApp(); });

  document.addEventListener('DOMContentLoaded', function () {
    var $ = function (s) { return document.querySelector(s); };
    var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
    var EN = /^en/.test(document.documentElement.lang); // página em inglês (/en)
    var lp = document.body.getAttribute('data-lp') || 'lp-principal';
    var pixel = function (name, params) { if (window.fisionPixel) window.fisionPixel.track(name, params); };

    // Jornada do lead (GTM / Pixel / GA4): visita, clique em cada chamada, preços vistos e dúvidas abertas
    pixel('ViewContent', { content_name: lp, content_category: 'landing' });
    var where = function (el) {
      if (el.closest('.sticky-cta')) return 'barra_fixa';
      if (el.closest('header.nav')) return 'menu';
      if (el.closest('footer')) return 'rodape';
      if (el.closest('.hero')) return 'topo';
      if (el.closest('#precos, #oferta')) return 'precos';
      if (el.closest('.cta-final')) return 'final';
      var s = el.closest('section'); return s && s.id ? s.id : 'pagina';
    };
    // botões de teste grátis (com ou sem ?lang= no endereço). data-cta diz a posição: primeira_dobra, oferta, fim_da_pagina…
    $$('a[href*="#/criar-conta"]').forEach(function (a) {
      a.addEventListener('click', function () {
        pixel('Lead', { content_name: lp, cta_local: where(a), cta_texto: a.textContent.trim().replace(/\s+/g, ' ').slice(0, 60), currency: 'BRL', value: 'plano' });
        pixel('LpCtaClick', { content_name: lp, cta_position: a.getAttribute('data-cta') || where(a) });
      });
    });
    // seções que mostram o interesse (demonstração, oferta, dúvidas): uma vez por seção a cada carregamento
    var secs = $$('[data-section]');
    if (secs.length && 'IntersectionObserver' in window) {
      var sio = new IntersectionObserver(function (en) {
        en.forEach(function (e) {
          if (!e.isIntersecting) return;
          sio.unobserve(e.target);
          pixel('LpSectionView', { content_name: lp, section_id: e.target.getAttribute('data-section') });
        });
      }, { threshold: 0.35 });
      secs.forEach(function (el) { sio.observe(el); });
    }
    // demonstração: quando o "SIM" aparece no celular, a consulta vira "Confirmado" na agenda
    var demoTag = $('.js-demo-tag'); var demoOut = $('.js-demo-chat .msg.out');
    if (demoTag && demoOut && 'MutationObserver' in window) {
      var setDemo = function (ok) { demoTag.textContent = ok ? 'Confirmado' : 'Agendado'; demoTag.classList.toggle('ok', ok); demoTag.classList.toggle('flash', ok); };
      new MutationObserver(function () {
        if (demoOut.classList.contains('on')) setTimeout(function () { if (demoOut.classList.contains('on')) setDemo(true); }, 700);
        else setDemo(false);
      }).observe(demoOut, { attributes: true, attributeFilter: ['class'] });
    }
    var price = $('#precos .price-card, #oferta .price-card') || $('#precos, #oferta');
    if (price && 'IntersectionObserver' in window) {
      var pio = new IntersectionObserver(function (en) {
        if (en.some(function (e) { return e.isIntersecting; })) { pixel('PriceView', { content_name: lp }); pio.disconnect(); }
      }, { threshold: 0.3 });
      pio.observe(price);
    }
    $$('.faq details').forEach(function (d) {
      var sent = false;
      d.addEventListener('toggle', function () {
        if (d.open && !sent) { sent = true; var s = d.querySelector('summary'); pixel('FaqOpen', { content_name: lp, pergunta: s ? s.textContent.trim().slice(0, 80) : '' }); }
      });
    });

    // menu no celular
    var nav = $('.nav'); var toggle = $('.nav-toggle');
    if (nav && toggle) {
      toggle.addEventListener('click', function () {
        var open = nav.classList.toggle('open');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      $$('.nav-links a').forEach(function (a) { a.addEventListener('click', function () { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); }); });
    }

    // topo com fundo ao rolar; barra fixa de chamada no celular depois do topo
    var sticky = $('.sticky-cta');
    var onScroll = function () {
      if (nav) nav.classList.toggle('scrolled', window.scrollY > 10);
      if (sticky) sticky.classList.toggle('show', window.scrollY > 520);
    };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

    // animação de entrada das seções
    if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
      }, { threshold: 0.12 });
      $$('.section-head, .feat, .split-copy, .phone, .paycard, .steps li, .price-card, .faq details, .sec-list li, .pain').forEach(function (el) { el.classList.add('reveal'); io.observe(el); });
    }

    $$('.js-year').forEach(function (el) { el.textContent = new Date().getFullYear(); });

    // conversa do WhatsApp animada em loop: "digitando…", mensagens surgindo uma a uma e recomeço
    $$('.phone .chat').forEach(function (chat) {
      var msgs = Array.prototype.slice.call(chat.querySelectorAll('.msg'));
      if (!msgs.length) return;
      var status = chat.parentNode.querySelector('.phone-top small');
      var online = status ? status.textContent : '';
      chat.style.minHeight = chat.offsetHeight + 'px'; // mantém o tamanho do celular durante a animação
      chat.classList.add('anim');
      var typing = document.createElement('div');
      typing.className = 'msg in typing'; typing.setAttribute('aria-hidden', 'true');
      for (var k = 0; k < 3; k++) typing.appendChild(document.createElement('i'));
      var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      var setStatus = function (t) { if (status) status.textContent = t; };
      var run = async function () {
        for (;;) {
          chat.classList.remove('fade');
          msgs.forEach(function (m) { m.classList.remove('on'); });
          await wait(700);
          for (var i = 0; i < msgs.length; i++) {
            var m = msgs[i];
            if (m.classList.contains('in')) {
              chat.insertBefore(typing, m); setStatus(EN ? 'typing…' : 'digitando…');
              await wait(Math.min(2200, 700 + m.textContent.length * 12));
              typing.remove(); setStatus(online);
            } else await wait(1300); // o paciente lê e responde
            m.classList.add('on');
            await wait(900);
          }
          await wait(3200);
          chat.classList.add('fade');
          await wait(600);
        }
      };
      run();
    });

    // QR Code ilustrativo do cartão de pagamento (gerado pelo mesmo módulo do sistema)
    var qrEl = $('.js-qr');
    if (qrEl) import('/js/qr.js').then(function (m) { qrEl.innerHTML = m.qrSvg('Fision - exemplo ilustrativo de pagamento Pix', 3); }).catch(function () {});

    // preço e dias de teste configurados no painel administrativo
    var setText = function (sel, txt) { $$(sel).forEach(function (el) { el.textContent = txt; }); };
    fetch('/api/public/plan').then(function (r) { return r.json(); }).then(function (p) {
      var days = Number(p.trial_days) || 0;
      if (days && EN) {
        setText('.js-trial-label', '— ' + days + ' days');
        setText('.js-trial-text', days + '-day free trial with every feature included, no credit card.');
        setText('.js-trial-days-text', 'for ' + days + ' days ');
        setText('.js-trial-days', String(days));
      } else if (days) {
        setText('.js-trial-label', '— ' + days + ' dias');
        setText('.js-trial-text', days + ' dias de teste grátis com tudo liberado, sem cartão de crédito.');
        setText('.js-trial-days-text', 'por ' + days + ' dias ');
        setText('.js-trial-days', String(days));
      }
      // página em inglês (/en): preço em dólar configurado no /admin (PRICE_USD)
      if (EN) {
        if (p.price_usd) {
          setText('.js-price', Number(p.price_usd).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
          setText('.js-price-per', '/month');
        }
      } else if (p.price) {
        var brl = function (v) { return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
        setText('.js-price', brl(p.price));
        setText('.js-price-inline', brl(p.price));
        setText('.js-price-per', '/mês');
        setText('.js-price-day', brl(Math.ceil((p.price / 30) * 100) / 100));
        $$('.js-price-day-box').forEach(function (el) { el.hidden = false; });
      }
      if (p.support_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.support_email)) {
        $$('.js-support').forEach(function (s) { s.href = 'mailto:' + p.support_email; s.hidden = false; });
      }
    }).catch(function () { /* mantém os textos padrão */ });
  });
})();
