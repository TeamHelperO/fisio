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

    function renderPlans(p) {
      var brl = function (v) { return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
      var min = Math.min.apply(null, p.plans.map(function (x) { return Number(x.price); }));
      var max = Math.max.apply(null, p.plans.map(function (x) { return Number(x.price); }));
      setText('.js-price-inline', (p.plans.length > 1 ? 'a partir de ' : '') + brl(min));
      $$('.js-price-day-box').forEach(function (el) { el.hidden = true; });
      $$('.js-faq-price').forEach(function (el) {
        el.textContent = p.plans.length > 1 ? 'Depende do plano: de ' + brl(min) + ' a ' + brl(max) + ' por mês. No teste grátis você usa todos os recursos. Sem fidelidade: você cancela quando quiser.'
          : brl(min) + ' por mês. Sem fidelidade: você cancela quando quiser.';
      });
      var el = function (tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
      var feats = p.features_all || {};
      // diferença entre os planos (pergunta frequente): só o número de profissionais, ou também recursos
      var sameFeats = p.plans.every(function (x) { return x.features.slice().sort().join() === p.plans[0].features.slice().sort().join(); });
      var pros = function (x) { return x.max_pros ? (x.max_pros === 1 ? '1 profissional' : 'até ' + x.max_pros + ' profissionais') : 'profissionais sem limite'; };
      $$('.js-faq-diff').forEach(function (el) {
        el.textContent = p.plans.length < 2 ? 'Há um plano só, com ' + pros(p.plans[0]) + '.'
          : sameFeats ? 'O número de profissionais: ' + p.plans.map(function (x) { return x.name + ' com ' + pros(x); }).join(', ') + '. Os recursos são os mesmos em todos.'
            : 'O número de profissionais e alguns recursos. Os cartões dos planos, acima, mostram o que cada um inclui.';
      });
      $$('.js-plans, .price-card').forEach(function (old) {
        var link = old.querySelector('a.btn'); var href = link ? link.getAttribute('href') : '/app?lang=pt#/criar-conta';
        var days = (old.querySelector('.js-trial-days') || {}).textContent || String(p.trial_days || 7);
        var grid = el('div', 'plans-grid');
        p.plans.forEach(function (pl) {
          var c = el('div', 'plan' + (pl.highlight ? ' hl' : ''));
          if (pl.highlight) c.appendChild(el('span', 'plan-tag', 'Mais escolhido'));
          c.appendChild(el('h3', null, pl.name));
          var pr = el('div', 'price'); pr.appendChild(el('span', null, brl(pl.price))); pr.appendChild(el('small', null, '/mês')); c.appendChild(pr);
          if (pl.description) c.appendChild(el('p', 'plan-desc', pl.description));
          var ul = el('ul', 'checks');
          ul.appendChild(el('li', null, pl.max_pros ? (pl.max_pros === 1 ? '1 profissional' : 'Até ' + pl.max_pros + ' profissionais') : 'Profissionais sem limite'));
          ul.appendChild(el('li', null, 'Agenda, prontuário, financeiro e recibos'));
          // recursos: todos iguais → uma linha; diferentes → lista com o que fica de fora riscado
          if (sameFeats && pl.features.length === Object.keys(feats).length) ul.appendChild(el('li', null, 'Todos os recursos: WhatsApp, agendamento online, portal do paciente, Pix, exercícios e assinatura digital'));
          else Object.keys(feats).forEach(function (k) { ul.appendChild(el('li', pl.features.indexOf(k) >= 0 ? null : 'off', feats[k])); });
          c.appendChild(ul);
          var a = el('a', 'btn ' + (pl.highlight ? 'btn-primary' : 'btn-soft') + ' btn-block', 'Testar grátis por ' + days + ' dias');
          a.href = href; a.setAttribute('data-cta', 'plano-' + pl.id);
          c.appendChild(a);
          grid.appendChild(c);
        });
        var note = el('p', 'micro plans-note', 'Profissionais são administradores e fisioterapeutas; a recepção não conta no limite. Todos os planos começam com ' + days + ' dias grátis com tudo liberado, sem cartão.');
        var box = el('div', 'plans-wrap'); box.appendChild(grid); box.appendChild(note);
        old.parentNode.insertBefore(box, old);
        old.parentNode.removeChild(old);
      });
    }

    // calculadora: quanto as faltas custam por mês (só com os números que o visitante digita)
    var calc = $('.js-calc'); var cheapest = null;
    var brlFmt = function (v) { return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
    var drawCalc = function () {
      if (!calc) return;
      var price = Math.max(0, Number(String($('.js-calc-price').value).replace(',', '.')) || 0);
      var miss = Math.max(0, Math.floor(Number($('.js-calc-miss').value) || 0));
      var loss = price * miss;
      $('.js-calc-loss').textContent = brlFmt(loss);
      var cmp = $('.js-calc-compare');
      if (cheapest && price > 0) {
        var n = Math.ceil(cheapest / price);
        cmp.textContent = 'O plano mais barato da Fision custa ' + brlFmt(cheapest) + ' por mês: ' + (cheapest < price ? 'menos do que 1 sessão' : 'o valor de ' + n + (n === 1 ? ' sessão' : ' sessões')) + '.';
        cmp.hidden = false;
      } else cmp.hidden = true;
    };
    if (calc) { $$('.js-calc input').forEach(function (i) { i.addEventListener('input', drawCalc); }); drawCalc(); }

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
      // planos criados no /admin: um cartão por plano (só na página em português)
      if (!EN && p.plans && p.plans.length) renderPlans(p);
      if (!EN && p.price) { cheapest = Number(p.price); drawCalc(); }
      // WhatsApp da Fision (o número conectado no /admin): botão para tirar dúvidas antes de testar
      if (!EN && p.whatsapp && /^\d{10,15}$/.test(p.whatsapp)) {
        var waUrl = 'https://wa.me/' + p.whatsapp + '?text=' + encodeURIComponent('Olá! Quero saber mais sobre a Fision.');
        $$('.js-wa').forEach(function (a) { a.href = waUrl; a.hidden = false; a.addEventListener('click', function () { pixel('LpCtaClick', { content_name: lp, cta_position: 'whatsapp' }); pixel('Lead', { content_name: lp, cta_local: 'whatsapp', currency: 'BRL', value: 'plano' }); }); });
        $$('.js-wa-text').forEach(function (s) { s.hidden = false; });
      }
      if (p.support_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.support_email)) {
        $$('.js-support').forEach(function (s) { s.href = 'mailto:' + p.support_email; s.hidden = false; });
      }
    }).catch(function () { /* mantém os textos padrão */ });
  });
})();
