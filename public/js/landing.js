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
    // Um ouvinte só para a página toda: vale também para os botões dos planos, montados depois de carregar.
    var leadFor = function (a, perfil) {
      var p = { content_name: lp, cta_local: where(a), cta_texto: a.textContent.trim().replace(/\s+/g, ' ').slice(0, 60), currency: 'BRL', value: 'plano' };
      if (perfil) { p.perfil = perfil; p.content_category = perfil; }
      pixel('Lead', p);
      pixel('LpCtaClick', { content_name: lp, cta_position: a.getAttribute('data-cta') || where(a) });
    };
    var askPerfil = document.body.getAttribute('data-perfil') === 'on'; // /comece: pergunta "O que você é?" antes do cadastro
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href*="#/criar-conta"]');
      if (!a) return;
      if (!askPerfil) { leadFor(a); return; }
      e.preventDefault();
      perfilDialog(a);
    });

    // ---- "O que você é?" (/comece) ----
    // Fisioterapeuta autônomo ou clínica com equipe seguem para o cadastro com o perfil escolhido (fica na conta e no
    // painel admin). Estudante não cria conta de teste: não é cliente agora, e o Meta aprende a não trazer esse perfil.
    var PERFIS = {
      autonomo: { title: 'Fisioterapeuta autônomo', text: 'Sistema para 1 profissional organizar a agenda, os atendimentos, os prontuários e os recebimentos.' },
      clinica: { title: 'Clínica ou consultório com equipe', text: 'Sistema para quem tem 2 ou mais profissionais ou recepção: agenda e gestão de toda a equipe em um lugar só.' },
      estudante: { title: 'Sou estudante', text: 'Ainda estou na faculdade e quero conhecer.' },
    };
    var savePerfil = function (v) { try { localStorage.setItem('fision_perfil', JSON.stringify({ v: v, at: Date.now() })); } catch (err) { /* navegação privada */ } };
    var withPerfil = function (href, v) {
      var i = href.indexOf('#'); var base = i >= 0 ? href.slice(0, i) : href; var hash = i >= 0 ? href.slice(i) : '';
      base = base.replace(/([?&])perfil=[^&]*&?/, '$1').replace(/[?&]$/, '');
      return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'perfil=' + v + hash;
    };
    var node = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    var svgIcon = function (path) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = path; return s; };
    function perfilDialog(link) {
      if (document.querySelector('.perfil-modal')) return;
      var last = document.activeElement;
      var wrap = node('div', 'perfil-modal'); wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'perfil-title');
      var box = node('div', 'perfil-box');
      var close = node('button', 'perfil-close'); close.type = 'button'; close.setAttribute('aria-label', 'Fechar'); close.appendChild(svgIcon('<path d="M18 6 6 18M6 6l12 12"/>'));
      var logo = node('img', 'perfil-logo'); logo.src = '/img/fision-logo.svg'; logo.alt = 'fision.'; logo.width = 107; logo.height = 36;
      var h = node('h2', null); h.id = 'perfil-title'; h.appendChild(document.createTextNode('O que ')); h.appendChild(node('em', null, 'você é?'));
      var sub = node('p', 'perfil-sub', 'Assim mostramos a Fision do jeito certo para a sua rotina.');
      var opts = node('div', 'perfil-opts'); opts.setAttribute('role', 'radiogroup'); opts.setAttribute('aria-labelledby', 'perfil-title');
      var desc = node('p', 'perfil-desc'); desc.setAttribute('aria-live', 'polite');
      var ok = node('button', 'btn btn-primary btn-lg btn-block perfil-ok', 'Confirmar'); ok.type = 'button'; ok.disabled = true;
      var chosen = null; var buttons = {};
      var pick = function (v) {
        chosen = v;
        Object.keys(buttons).forEach(function (k) { buttons[k].classList.toggle('on', k === v); buttons[k].setAttribute('aria-checked', k === v ? 'true' : 'false'); });
        desc.textContent = PERFIS[v].text; desc.classList.add('show');
        ok.disabled = false;
      };
      Object.keys(PERFIS).forEach(function (k) {
        var b = node('button', 'perfil-opt' + (k === 'estudante' ? ' small' : '')); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
        b.appendChild(svgIcon('<path d="M20 6 9 17l-5-5"/>')); b.appendChild(node('span', null, PERFIS[k].title));
        b.addEventListener('click', function () { pick(k); });
        buttons[k] = b; opts.appendChild(b);
      });
      var body = node('div', 'perfil-body');
      body.appendChild(logo); body.appendChild(h); body.appendChild(sub); body.appendChild(opts); body.appendChild(desc); body.appendChild(ok);
      box.appendChild(close); box.appendChild(body); wrap.appendChild(box);
      var done = function () { wrap.remove(); document.removeEventListener('keydown', onKey); document.body.classList.remove('perfil-open'); if (last && last.focus) last.focus(); };
      var onKey = function (e) {
        if (e.key === 'Escape') done();
        if (e.key === 'Tab') { // foco preso na janela
          var f = Array.prototype.slice.call(wrap.querySelectorAll('button:not([disabled]), a[href]'));
          if (!f.length) return;
          if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        }
      };
      close.addEventListener('click', done);
      wrap.addEventListener('click', function (e) { if (e.target === wrap) done(); });
      ok.addEventListener('click', function () {
        if (!chosen) return;
        savePerfil(chosen);
        if (chosen === 'estudante') {
          pixel('Estudante', { content_name: lp, perfil: 'estudante' });
          body.replaceChildren();
          var b2 = node('div', 'perfil-body perfil-student');
          b2.appendChild(logo);
          var h2 = node('h2', null); h2.id = 'perfil-title'; h2.appendChild(document.createTextNode('Que bom ter você ')); h2.appendChild(node('em', null, 'por aqui!'));
          b2.appendChild(h2);
          b2.appendChild(node('p', 'perfil-sub', 'A Fision é feita para quem já atende pacientes: agenda, prontuário, confirmação pelo WhatsApp e cobrança. O teste grátis faz mais sentido quando você começar a atender.'));
          b2.appendChild(node('p', 'perfil-sub', 'Guarde esta página: quando tiver seus primeiros pacientes, volte aqui e comece seu teste em minutos.'));
          var back = node('button', 'btn btn-primary btn-lg btn-block', 'Entendi'); back.type = 'button'; back.addEventListener('click', done);
          var again = node('button', 'perfil-link', 'Já atendo pacientes'); again.type = 'button';
          again.addEventListener('click', function () { done(); perfilDialog(link); });
          b2.appendChild(back); b2.appendChild(again);
          box.replaceChild(b2, body); back.focus();
          return;
        }
        leadFor(link, chosen);
        pixel('PerfilEscolhido', { content_name: lp, perfil: chosen });
        location.href = withPerfil(link.getAttribute('href'), chosen);
      });
      document.addEventListener('keydown', onKey);
      document.body.classList.add('perfil-open');
      document.body.appendChild(wrap);
      var pre = link.getAttribute('data-perfil'); // botão de um plano: já vem marcado (Solo → autônomo, com equipe → clínica)
      if (pre && PERFIS[pre]) { pick(pre); ok.focus(); } else buttons.autonomo.focus();
    }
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
          a.href = href; a.setAttribute('data-cta', 'plano-' + pl.id); a.setAttribute('data-perfil', pl.max_pros === 1 ? 'autonomo' : 'clinica');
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
