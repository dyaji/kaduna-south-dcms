import { api, state, html, render, $, $$, toast, fail, formData } from './lib.js';
import { syncQueue, queueCount } from './offline.js';

const VIEWS = {
  dashboard: { label: 'Dashboard', icon: '▦', roles: ['social', 'outreach', 'field_coord', 'council'], load: () => import('./views/dashboard.js') },
  social: { label: 'Social media', icon: '◎', roles: ['social', 'council'], load: () => import('./views/social.js') },
  people: { label: 'Supporters & agents', icon: '☰', roles: ['field_coord', 'outreach', 'canvasser'], load: () => import('./views/people.js') },
  outreach: { label: 'SMS & WhatsApp', icon: '✉', roles: ['outreach', 'council'], load: () => import('./views/outreach.js') },
  field: { label: 'Field reports', icon: '⚑', roles: ['field_coord', 'canvasser', 'council'], load: () => import('./views/field.js') },
  admin: { label: 'Administration', icon: '⚙', roles: [], load: () => import('./views/admin.js') },
};
const allowed = (v) => state.me && (state.me.role === 'admin' || VIEWS[v].roles.includes(state.me.role));
const home = () => (state.me.role === 'canvasser' ? 'field/new' : 'dashboard');

async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try {
    const me = await api('/auth/me');
    state.me = me.user; state.campaign = me.campaign_name;
    const [lgas, s] = await Promise.all([api('/geo/lgas'), api('/admin/settings')]);
    state.lgas = lgas; state.settings = s.settings; state.silence = s.silence_active;
  } catch (e) {
    if (e.status !== 401 && !navigator.onLine) return offlineShell();
    state.me = null;
  }
  route();
}
window.addEventListener('hashchange', route);
window.addEventListener('online', () => syncQueue().then(updateQueueBadge).catch(() => {}));

async function route() {
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  if (!state.me) return name === 'login' ? login() : (location.hash = '#/login');
  if (name === 'login' || !name || !VIEWS[name]) return (location.hash = '#/' + home());
  if (!allowed(name)) { location.hash = '#/' + home(); return; }
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  const main = shell(name);
  try {
    const mod = await VIEWS[name].load();
    await mod.default(main, rest);
  } catch (e) { render(main, html`<div class="card"><h2>Could not load this page</h2><p class="muted">${e.message}</p></div>`); }
}

function shell(active) {
  const root = $('#root');
  if (!$('.shell', root)) {
    const nav = Object.entries(VIEWS).filter(([k]) => allowed(k));
    const lga = state.me.lga_name ? ` · ${state.me.lga_name}` : '';
    render(root, html`<div class="mobilebar"><button class="link" data-menu aria-label="Menu" style="font-size:1.4rem">☰</button><strong>DCMS</strong><span class="muted small" data-qbadge></span></div>
    <div class="shell">
      <aside class="side" id="side">
        <div class="brand">SMK 2027 DCMS<small>Digital Campaign Management System · Kaduna South</small></div>
        <nav class="nav">${nav.map(([k, v]) => html`<a href="#/${k === 'field' && state.me.role === 'canvasser' ? 'field/new' : k}" data-v="${k}"><span aria-hidden="true">${v.icon}</span>${v.label}</a>`)}</nav>
        <div class="who"><strong>${state.me.full_name}</strong><div class="muted">${state.me.role.replace('_', ' ')}${lga}</div>
          <div class="muted small" data-qbadge></div>
          <div class="actions" style="margin-top:.6rem"><button class="link" data-pw>Change password</button> · <button class="link" data-logout>Sign out</button></div></div>
      </aside>
      <main class="main" id="main"></main>
    </div>`);
    $('[data-menu]', root).onclick = () => $('#side').classList.toggle('open');
    $('[data-logout]', root).onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); state.me = null; location.hash = '#/login'; location.reload(); };
    $('[data-pw]', root).onclick = changePassword;
    updateQueueBadge();
  }
  $$('.nav a', root).forEach((a) => a.classList.toggle('active', a.dataset.v === active));
  $('#side').classList.remove('open');
  const main = $('#main'); main.innerHTML = '<p class="muted">Loading…</p>';
  window.scrollTo(0, 0);
  return main;
}

export async function updateQueueBadge() {
  const n = await queueCount().catch(() => 0);
  $$('[data-qbadge]').forEach((b) => { b.textContent = n ? `${n} report${n > 1 ? 's' : ''} waiting to send` : ''; });
}

function login() {
  render($('#root'), html`<div class="login"><form class="card" id="lf">
    <h1>SMK 2027 DCMS</h1><p class="muted" style="margin-top:0">Digital Campaign Management System — Kaduna South Senatorial District</p>
    <div class="field"><label for="u">Username</label><input id="u" name="username" autocomplete="username" required autofocus></div>
    <div class="field"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required></div>
    <button class="primary" style="width:100%;justify-content:center">Sign in</button>
    <p class="muted small">Accounts are issued by the Directorate of ICT &amp; Digital Campaign.</p></form></div>`);
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/auth/login', { method: 'POST', body: formData(e.target) }); location.hash = '#/'; location.reload(); }
    catch (err) { fail(err); }
  };
}

function offlineShell() {
  // No connection and no session check possible: canvassers can still fill the report form.
  state.me = { role: 'canvasser', full_name: 'Offline', id: 0 };
  state.lgas = JSON.parse(localStorage.getItem('dcms.lgas') || '[]');
  toast('You are offline. Reports will be sent when you reconnect.');
  location.hash = '#/field/new'; route();
}

async function changePassword() {
  const { modal } = await import('./lib.js');
  const d = modal('Change password', html`<form id="cp">
    <div class="field"><label>Current password</label><input type="password" name="current_password" required autocomplete="current-password"></div>
    <div class="field"><label>New password</label><input type="password" name="new_password" minlength="10" required autocomplete="new-password"><div class="hint">At least 10 characters.</div></div>
    <button class="primary">Save</button></form>`);
  $('#cp', d).onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/auth/change-password', { method: 'POST', body: formData(e.target) }); toast('Password changed'); d.close(); } catch (err) { fail(err); }
  };
}

boot().then(() => { if (state.lgas.length) localStorage.setItem('dcms.lgas', JSON.stringify(state.lgas)); syncQueue().then(updateQueueBadge).catch(() => {}); });
