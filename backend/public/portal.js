// Shared helpers for all three screens
const $ = (s, r = document) => r.querySelector(s);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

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
  const err = el('div', { class: 'err' });
  const user = el('input', { autocomplete: 'username', required: true });
  const pass = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  const form = el('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: { username: user.value, password: pass.value } });
      if (needRole === 'lead' && r.role !== 'lead') throw new Error('This page is for team leads only');
      Auth.set(r);
      onOk(r);
    } catch (ex) { err.textContent = ex.message; }
  } },
    el('h2', {}, title), el('label', {}, 'Username'), user, el('label', {}, 'Password'), pass,
    el('button', { type: 'submit' }, 'Log in'), err);
  root.append(form);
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
  const links = [['/', 'Customer'], ['/agent', 'Agent'], ['/lead', 'Team Lead']];
  return el('header', { class: 'nav' },
    el('span', { class: 'brand' }, 'SupportSense'),
    links.map(([h, t]) => el('a', { href: h, class: h === active ? 'active' : '' }, t)));
}
