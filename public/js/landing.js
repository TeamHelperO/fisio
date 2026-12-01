// Landing page da Fision (/). Também leva os links antigos do sistema (/#/...) e o app instalado para /app.
(function () {
  // links antigos dos e-mails (ex.: /#/redefinir-senha?t=...) e o app instalado (que abria em "/")
  var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  var toApp = function () { location.replace('/app' + (location.hash.indexOf('#/') === 0 ? location.hash : '')); };
  if (location.hash.indexOf('#/') === 0 || standalone || navigator.standalone) { toApp(); return; }
  window.addEventListener('hashchange', function () { if (location.hash.indexOf('#/') === 0) toApp(); });

  document.addEventListener('DOMContentLoaded', function () {
    var $ = function (s) { return document.querySelector(s); };
    var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

    // menu no celular
    var nav = $('.nav'); var toggle = $('.nav-toggle');
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $$('.nav-links a').forEach(function (a) { a.addEventListener('click', function () { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); }); });

    // topo com fundo ao rolar
    var onScroll = function () { nav.classList.toggle('scrolled', window.scrollY > 10); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

    // animação de entrada das seções
    if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
      }, { threshold: 0.12 });
      $$('.section-head, .feat, .split-copy, .phone, .paycard, .steps li, .price-card, .faq details, .sec-list li').forEach(function (el) { el.classList.add('reveal'); io.observe(el); });
    }

    $('.js-year').textContent = new Date().getFullYear();

    // QR Code ilustrativo do cartão de pagamento (gerado pelo mesmo módulo do sistema)
    import('/js/qr.js').then(function (m) { var q = $('.js-qr'); if (q) q.innerHTML = m.qrSvg('Fision - exemplo ilustrativo de pagamento Pix', 3); }).catch(function () {});

    // preço e dias de teste configurados no painel administrativo
    fetch('/api/public/plan').then(function (r) { return r.json(); }).then(function (p) {
      var days = Number(p.trial_days) || 0;
      if (days) {
        $$('.js-trial-label').forEach(function (el) { el.textContent = '— ' + days + ' dias'; });
        $('.js-trial-text').textContent = days + ' dias de teste grátis com tudo liberado, sem cartão de crédito.';
        $('.js-trial-days-text').textContent = 'por ' + days + ' dias ';
      }
      if (p.price) {
        $('.js-price').textContent = Number(p.price).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        $('.js-price-per').textContent = '/mês';
      }
      if (p.support_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.support_email)) {
        var s = $('.js-support'); s.href = 'mailto:' + p.support_email; s.hidden = false;
      }
    }).catch(function () { /* mantém os textos padrão */ });
  });
})();
