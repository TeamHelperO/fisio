// Página pública de agendamento online: /agendar/<endereço-da-clínica>
// Funciona como a página da clínica ("link na bio"): capa, apresentação, botões de contato, serviços,
// equipe com foto e os horários livres para agendar com o profissional escolhido.
import { tr, h, icon, toast, WEEKDAYS, MONTHS, maskPhone, money } from './ui.js';
import { LANG, setLang, longDate, t } from './i18n.js';

const root = document.getElementById('root');
const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '');
const api = async (path, opts = {}) => {
  const res = await fetch(`/api/public/booking/${encodeURIComponent(slug)}${path}`, {
    method: opts.body ? 'POST' : 'GET', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fisio' }, body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (data && data.lang) await setLang(data.lang, { currency: data.currency }); // página do paciente: idioma da clínica
  if (!res.ok) throw Object.assign(new Error(data.error || 'Não foi possível carregar. Tente novamente.'), { status: res.status });
  return data;
};
const fmtLong = (d) => { if (LANG !== 'pt') return longDate(d); const x = new Date(`${d}T12:00`); return `${WEEKDAYS[x.getDay()]}, ${x.getDate()} de ${MONTHS[x.getMonth()].toLowerCase()}`; };
const initials = (name) => String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const avatar = (src, name, cls = '') => h('div', { class: `bk-avatar ${cls}` }, src ? h('img', { src, alt: name, loading: 'lazy' }) : h('span', null, initials(name)));
const fmtDur = (m) => (m >= 60 && m % 60 === 0 ? `${m / 60} h` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

async function main() {
  let info;
  try { info = await api(''); } catch (e) {
    root.replaceChildren(h('div', { class: 'bk-card bk-done' }, h('div', { class: 'bk-logo' }, icon('calendar', 26)), h('h1', { style: { fontSize: '20px' } }, 'Agendamento indisponível'), h('p', { class: 'bk-empty' }, e.message)));
    return;
  }
  document.title = tr(`Agendar — ${info.clinic}`);
  const pg = info.page || {};
  const pros = info.professionals || [];
  const services = info.services || [];
  const single = pros.length === 1 ? pros[0] : null;
  const st = { prof: single, service: null, days: null, day: null, time: null, dur: info.slot_minutes };

  // ---- capa ----
  const goAgenda = () => document.getElementById('horarios')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const links = [
    h('button', { type: 'button', class: 'btn primary bk-cta', onclick: goAgenda }, icon('calendar', 17), 'Agendar horário'),
    pg.whatsapp ? h('a', { class: 'bk-link', href: `https://wa.me/${pg.whatsapp}?text=${encodeURIComponent(`Olá! Vim pela página de agendamento da ${info.clinic}.`)}`, target: '_blank', rel: 'noopener' }, icon('msg', 17), 'WhatsApp') : null,
    pg.instagram ? h('a', { class: 'bk-link', href: `https://instagram.com/${encodeURIComponent(pg.instagram)}`, target: '_blank', rel: 'noopener' }, icon('instagram', 17), 'Instagram') : null,
    pg.map ? h('a', { class: 'bk-link', href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pg.map)}`, target: '_blank', rel: 'noopener' }, icon('mapPin', 17), 'Como chegar') : null,
  ].filter(Boolean);
  // a foto da capa: o logo da clínica; sem logo, a foto do profissional quando ele atende sozinho
  const heroPic = pg.logo || (single && single.photo) || null;
  const hero = h('header', { class: 'bk-hero' },
    h('div', { class: `bk-banner ${pg.banner ? '' : 'empty'}` }, pg.banner ? h('img', { src: pg.banner, alt: '' }) : null),
    h('div', { class: 'bk-hero-body' },
      avatar(heroPic, info.clinic, 'bk-hero-avatar'),
      h('h1', null, info.clinic),
      single && single.specialty ? h('p', { class: 'bk-spec' }, single.specialty) : null,
      pg.bio ? h('p', { class: 'bk-bio' }, pg.bio) : null,
      info.address ? h('p', { class: 'bk-addr' }, icon('mapPin', 14), info.address) : null,
      h('div', { class: 'bk-links' }, links)));

  // ---- serviços ----
  const svcBox = h('div', { class: 'bk-svcs' });
  function renderServices() {
    svcBox.replaceChildren(...services.map((s) => h('button', { type: 'button', class: `bk-svc ${st.service?.id === s.id ? 'on' : ''}`, 'aria-pressed': String(st.service?.id === s.id),
      onclick: () => { st.service = st.service?.id === s.id ? null : s; st.day = null; st.time = null; renderServices(); loadDays(); } },
    h('b', null, s.name), h('small', null, icon('clock', 13), fmtDur(s.duration)), s.price != null ? h('span', { class: 'bk-price' }, money(s.price)) : null)));
  }

  // ---- equipe ----
  const pickPro = (p) => { st.prof = p; st.day = null; st.time = null; renderProfs(); loadDays(); goAgenda(); };
  const team = pros.length > 1 ? h('section', { class: 'bk-section' }, h('h2', null, 'Nossa equipe'),
    h('div', { class: 'bk-team' }, pros.map((p) => h('article', { class: 'bk-pro' },
      avatar(p.photo, p.name, 'bk-pro-avatar'),
      h('h3', null, p.name),
      p.specialty ? h('p', { class: 'bk-spec' }, p.specialty) : null,
      p.crefito ? h('small', { class: 'bk-cref' }, `CREFITO ${p.crefito}`) : null,
      p.bio ? h('p', { class: 'bk-pro-bio' }, p.bio) : null,
      h('button', { type: 'button', class: 'btn sm primary', onclick: () => pickPro(p) }, `Agendar com ${p.name.split(' ')[0]}`)))))
    : single && (single.bio || single.photo) && !pg.bio ? h('section', { class: 'bk-section' }, h('h2', null, 'Quem vai te atender'),
      h('article', { class: 'bk-pro bk-pro-solo' }, avatar(single.photo, single.name, 'bk-pro-avatar'),
        h('div', null, h('h3', null, single.name), single.specialty ? h('p', { class: 'bk-spec' }, single.specialty) : null,
          single.crefito ? h('small', { class: 'bk-cref' }, `CREFITO ${single.crefito}`) : null, single.bio ? h('p', { class: 'bk-pro-bio' }, single.bio) : null)))
      : null;

  // ---- agenda ----
  const profBox = h('div', { class: 'bk-pros' });
  const dayBox = h('div'); const slotBox = h('div'); const formBox = h('div');
  const step = (n, title, body) => h('section', { class: 'bk-card' }, h('h2', null, h('span', { class: 'bk-step' }, n), title), body);

  function renderProfs() {
    profBox.replaceChildren(...pros.map((p) => h('button', { type: 'button', class: `bk-chip bk-chip-pro ${st.prof?.id === p.id ? 'on' : ''}`, onclick: () => { st.prof = p; st.day = null; st.time = null; renderProfs(); loadDays(); } },
      avatar(p.photo, p.name, 'bk-chip-avatar'), p.name)));
  }
  async function loadDays() {
    st.days = null; renderDays(); renderSlots(); renderForm();
    if (!st.prof) return;
    try {
      const r = await api(`/slots?professional_id=${st.prof.id}${st.service ? `&service_id=${st.service.id}` : ''}`);
      st.days = r.days; st.dur = r.duration || info.slot_minutes;
    } catch (e) { toast(e.message, 'error'); st.days = {}; }
    const first = Object.keys(st.days)[0];
    st.day = first || null; renderDays(); renderSlots();
  }
  function renderDays() {
    if (!st.prof) { dayBox.replaceChildren(h('p', { class: 'bk-empty' }, 'Escolha um profissional acima.')); return; }
    if (!st.days) { dayBox.replaceChildren(h('p', { class: 'bk-empty' }, 'Buscando horários livres…')); return; }
    const days = Object.keys(st.days);
    if (!days.length) { dayBox.replaceChildren(h('p', { class: 'bk-empty' }, 'Não há horários livres nos próximos dias. Entre em contato com a clínica.')); return; }
    dayBox.replaceChildren(h('div', { class: 'bk-days' }, days.map((d) => {
      const x = new Date(`${d}T12:00`);
      return h('button', { type: 'button', class: `bk-chip bk-day ${st.day === d ? 'on' : ''}`, onclick: () => { st.day = d; st.time = null; renderDays(); renderSlots(); renderForm(); } },
        h('small', null, WEEKDAYS[x.getDay()]), h('b', null, x.getDate()), h('small', null, MONTHS[x.getMonth()].slice(0, 3)));
    })));
  }
  function renderSlots() {
    if (!st.day || !st.days?.[st.day]) { slotBox.replaceChildren(); return; }
    slotBox.replaceChildren(h('p', { style: { margin: '14px 0 8px', fontSize: '14px' } }, h('b', null, fmtLong(st.day))),
      h('div', { class: 'bk-slots' }, st.days[st.day].map((tm) => h('button', { type: 'button', class: `bk-chip ${st.time === tm ? 'on' : ''}`, onclick: () => { st.time = tm; renderSlots(); renderForm(); } }, tm))));
  }
  function renderForm() {
    if (!st.time) { formBox.replaceChildren(); return; }
    const f = {
      name: h('input', { class: 'input', autocomplete: 'name', required: true, maxLength: 120 }),
      phone: h('input', { class: 'input', type: 'tel', autocomplete: 'tel', required: true, placeholder: '(11) 99999-9999', oninput: (e) => { e.target.value = maskPhone(e.target.value); } }),
      email: h('input', { class: 'input', type: 'email', autocomplete: 'email', placeholder: 'para receber a confirmação' }),
      notes: h('textarea', { class: 'input', rows: 2, maxLength: 500, placeholder: 'Opcional: motivo da consulta, convênio, dúvidas' }),
      consent: h('input', { type: 'checkbox' }),
      website: h('input', { tabindex: '-1', autocomplete: 'off' }),
    };
    const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%', padding: '12px' } }, info.mode === 'automatico' ? 'Confirmar agendamento' : 'Pedir este horário');
    formBox.replaceChildren(step(pros.length > 1 ? 3 : 2, 'Seus dados', h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      if (!f.consent.checked) return toast('Marque a caixa de consentimento para continuar', 'error');
      btn.disabled = true;
      try {
        const r = await api('', { body: { professional_id: st.prof.id, service_id: st.service?.id, start: `${st.day}T${st.time}`, name: f.name.value, phone: f.phone.value, email: f.email.value, notes: f.notes.value, consent: true, website: f.website.value } });
        done(r.status, f.email.value);
      } catch (err) {
        toast(err.message, 'error'); btn.disabled = false;
        if (err.status === 409) { st.time = null; loadDays(); }
      }
    } },
    h('div', { class: 'bk-summary' }, h('b', null, `${fmtLong(st.day)} às ${st.time}`), ` ${t('com {0} · {1} min', st.prof.name, st.dur)}`, st.service ? h('div', null, st.service.name) : null),
    h('label', { class: 'field' }, h('span', null, 'Nome completo'), f.name),
    h('label', { class: 'field' }, h('span', null, 'Telefone / WhatsApp'), f.phone),
    h('label', { class: 'field' }, h('span', null, 'E-mail'), f.email),
    h('label', { class: 'field' }, h('span', null, 'Observações'), f.notes),
    h('div', { class: 'bk-hp', 'aria-hidden': 'true' }, h('label', null, 'Não preencha', f.website)),
    h('label', { class: 'bk-consent' }, f.consent, h('span', null, `Concordo que a ${info.clinic} use estes dados para agendar e realizar meu atendimento, conforme a `,
      h('a', { href: '/privacidade.html', target: '_blank', rel: 'noopener' }, 'Política de Privacidade'), ' (LGPD).')),
    btn)));
    setTimeout(() => f.name.focus(), 50);
  }
  function done(status, email) {
    const ok = status === 'aceito';
    root.replaceChildren(hero, h('div', { class: 'bk-card bk-done' }, h('div', { class: 'bk-logo' }, icon('check', 28)),
      h('h1', { style: { fontSize: '20px', margin: '0 0 8px' } }, ok ? 'Agendamento confirmado!' : 'Pedido enviado!'),
      h('p', { style: { margin: '0 0 6px' } }, h('b', null, `${fmtLong(st.day)} às ${st.time}`), ` ${t('com {0}', st.prof.name)}`),
      h('p', { class: 'bk-empty' }, ok ? (email ? 'Enviamos a confirmação para o seu e-mail.' : 'Anote o horário. Se não puder comparecer, avise a clínica.')
        : `A clínica vai confirmar o horário${email ? ' e você receberá um e-mail' : ''}. Se precisar, entre em contato${info.phone ? ` pelo ${info.phone}` : ''}.`)),
    foot());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  const foot = () => h('p', { class: 'bk-foot' }, 'Agendamento online por ', h('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Fision'));

  const agenda = h('div', { id: 'horarios', class: 'bk-agenda' },
    h('h2', { class: 'bk-agenda-title' }, 'Agende seu horário'),
    services.length ? h('div', { class: 'bk-card' }, h('h2', null, 'Serviço ', h('small', { class: 'bk-opt' }, '(opcional)')), svcBox) : null,
    pros.length > 1 ? step(1, 'Profissional', profBox) : null,
    step(pros.length > 1 ? 2 : 1, 'Dia e horário', h('div', null, dayBox, slotBox)), formBox);
  root.replaceChildren(...[hero,
    services.length ? h('section', { class: 'bk-section' }, h('h2', null, 'Serviços'), h('div', { class: 'bk-svc-scroll' }, services.map((s) => h('div', { class: 'bk-svc-card' },
      h('b', null, s.name), h('small', null, icon('clock', 13), fmtDur(s.duration)), s.price != null ? h('span', { class: 'bk-price' }, money(s.price)) : null,
      h('button', { type: 'button', class: 'bk-svc-go', onclick: () => { st.service = s; st.day = null; st.time = null; renderServices(); loadDays(); goAgenda(); } }, 'Agendar'))))) : null,
    team,
    info.intro ? h('div', { class: 'bk-card bk-intro' }, info.intro) : null,
    agenda, foot()].filter(Boolean));
  renderServices(); renderProfs(); loadDays();
}
main();
