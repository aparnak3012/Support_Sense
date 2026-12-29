// Shared helpers for all three screens
const $ = (s, r = document) => r.querySelector(s);

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'for' || k === 'tabindex' || k === 'autocorrect' || k === 'autocapitalize' || k === 'enterkeyhint') e.setAttribute(k, String(v));
    else e[k] = v;
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}

function svgIcon(pathD, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  for (const d of Array.isArray(pathD) ? pathD : [pathD]) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

const ICONS = {
  logo: ['M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z', 'M9 12l2 2 4-4'],
  help: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  agent: ['M3 18v-6a9 9 0 0 1 18 0v6', 'M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z'],
  lead: ['M3 3v18h18', 'M18 17V9', 'M13 17V5', 'M8 17v-3'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'M16 17l5-5-5-5', 'M21 12H9'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35'],
  ticket: ['M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z'],
  doc: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6'],
  spark: ['M12 3l1.9 5.8L20 10.7l-5.8 1.9L12 18.4l-1.9-5.8L4 10.7l5.8-1.9z'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
  alert: ['M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z', 'M12 9v4', 'M12 17h.01'],
  check: ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4L12 14.01l-3-3'],
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'],
};

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmtStatus = (s) => ({
  ALL: 'All',
  NEW: 'New',
  AI_ANSWERED: 'AI Answered',
  ESCALATED: 'Escalated',
  RESOLVED: 'Resolved',
}[s] || String(s || '').replaceAll('_', ' '));

function confidenceCell(conf) {
  if (conf == null) return el('span', { class: 'muted' }, '—');
  const pct = Math.round(conf * 100);
  const tone = pct >= 70 ? 'high' : pct >= 45 ? 'mid' : 'low';
  const fill = el('span', { class: 'conf-fill ' + tone });
  fill.style.inlineSize = pct + '%';
  return el('span', { class: 'conf' },
    el('span', { class: 'conf-track', 'aria-hidden': 'true' }, fill),
    el('span', {}, pct + '%'));
}

const Auth = {
  get token() { try { return sessionStorage.getItem('ss_token'); } catch { return null; } },
  set(r) { try { sessionStorage.setItem('ss_token', r.token); sessionStorage.setItem('ss_role', r.role); } catch {} },
  clear() { try { sessionStorage.clear(); } catch {} },
};

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (Auth.token) headers.Authorization = 'Bearer ' + Auth.token;
  const res = await fetch(path, { ...opts, headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Request failed (' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Render a login form into `root`; calls onOk() after a successful login with an allowed role. */
function showLogin(root, title, needRole, onOk) {
  root.replaceChildren();
  const err = el('div', { class: 'status-banner error', role: 'alert' });
  const user = el('input', {
    id: 'login-user', name: 'username', autocomplete: 'username',
    autocorrect: 'off', autocapitalize: 'none', spellcheck: false,
    enterkeyhint: 'next', required: true, placeholder: needRole === 'lead' ? 'lead' : 'agent',
  });
  const pass = el('input', {
    id: 'login-pass', name: 'password', type: 'password', autocomplete: 'current-password',
    enterkeyhint: 'done', required: true, placeholder: 'Enter password',
  });
  const subtitle = needRole === 'lead'
    ? 'Sign in with your team lead account to view analytics.'
    : 'Sign in with your support agent account to manage tickets.';

  const form = el('form', {
    class: 'card login',
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      try {
        const r = await api('/api/auth/login', { method: 'POST', body: { username: user.value, password: pass.value } });
        if (needRole === 'lead' && r.role !== 'lead') throw new Error('This page is for team leads only');
        Auth.set(r);
        onOk(r);
      } catch (ex) { err.textContent = ex.message; }
    },
  },
    el('div', { class: 'login-brand' },
      el('span', { class: 'brand-mark' }, svgIcon(ICONS.logo, 18)),
      el('div', {}, el('h2', {}, title), el('div', { class: 'login-sub' }, subtitle))),
    el('label', { for: 'login-user' }, 'Username'), user,
    el('label', { for: 'login-pass' }, 'Password'), pass,
    el('button', { type: 'submit', class: 'form-submit' }, 'Sign in'),
    err);

  root.append(el('div', { class: 'login-wrap' }, form));
  user.focus();
}

/** Gate a page behind login. Calls start() when authorised. */
async function gate(root, title, needRole, start) {
  if (Auth.token) {
    try {
      const me = await api('/api/auth/me');
      if (needRole !== 'lead' || me.role === 'lead') return start(me);
    } catch { Auth.clear(); }
  }
  showLogin(root, title, needRole, start);
}

async function doLogout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  Auth.clear();
  location.reload();
}

function navBar(active) {
  const links = [
    ['/', 'Customer', ICONS.help],
    ['/agent', 'Agent', ICONS.agent],
    ['/lead', 'Team Lead', ICONS.lead],
  ];
  return el('header', { class: 'nav' },
    el('div', { class: 'nav-inner' },
      el('a', { href: '/', class: 'brand' },
        el('span', { class: 'brand-mark' }, svgIcon(ICONS.logo, 18)),
        el('span', {}, 'SupportSense'),
        el('span', { class: 'brand-sub' }, 'ShopEasy')),
      el('nav', { class: 'nav-links', 'aria-label': 'Primary' },
        links.map(([h, t, icon]) => el('a', {
          href: h,
          class: h === active ? 'active' : '',
          'aria-current': h === active ? 'page' : null,
        }, svgIcon(icon, 14), el('span', {}, t))))));
}

function siteFooter() {
  return el('footer', { class: 'app-footer' },
    el('div', { class: 'footer-inner' },
      el('span', {}, '© ' + new Date().getFullYear() + ' SupportSense · ShopEasy Support'),
      el('div', { class: 'footer-links' },
        el('a', { href: '/' }, 'Help Center'),
        el('a', { href: '/agent' }, 'Agent Portal'),
        el('a', { href: '/lead' }, 'Analytics'))));
}
