const $ = (sel) => document.querySelector(sel);

const state = {
  token: localStorage.getItem('wallight_token') || null,
  user: null,
  category: 'all',
  q: '',
  authMode: 'login',
  file: null
};

/* ---------------- API ---------------- */
async function api(path, options = {}) {
  const headers = Object.assign({}, options.headers);
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch('/api' + path, { ...options, headers });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

/* ---------------- Toast ---------------- */
let toastTimer;
function toast(msg, type = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

/* ---------------- Auth ---------------- */
async function loadMe() {
  if (!state.token) { state.user = null; renderAuth(); return; }
  try {
    const { user } = await api('/auth/me');
    state.user = user;
  } catch {
    state.token = null;
    localStorage.removeItem('wallight_token');
    state.user = null;
  }
  renderAuth();
}

function renderAuth() {
  const area = $('#authArea');
  area.innerHTML = '';

  if (state.user) {
    const chip = document.createElement('div');
    chip.className = 'user-chip';
    chip.innerHTML = `
      <div class="avatar">${state.user.username[0].toUpperCase()}</div>
      <span>${state.user.username}</span>
    `;

    const uploadBtn = document.createElement('button');
    uploadBtn.className = 'btn primary';
    uploadBtn.textContent = '⬆ Upload';
    uploadBtn.onclick = openUpload;

    const logout = document.createElement('button');
    logout.className = 'btn ghost';
    logout.textContent = 'Log out';
    logout.onclick = () => {
      state.token = null;
      state.user = null;
      localStorage.removeItem('wallight_token');
      renderAuth();
      loadWallpapers();
      toast('Logged out');
    };

    area.append(chip, uploadBtn, logout);
  } else {
    const login = document.createElement('button');
    login.className = 'btn primary';
    login.textContent = 'Log in';
    login.onclick = () => openAuth('login');
    area.appendChild(login);
  }
}

function openAuth(mode = 'login') {
  state.authMode = mode;
  const isLogin = mode === 'login';
  $('#authTitle').textContent = isLogin ? 'Welcome back' : 'Create your account';
  $('#authSub').textContent = isLogin
    ? 'Log in to upload and manage your wallpapers.'
    : 'Sign up free — takes 5 seconds.';
  $('#authSubmit').textContent = isLogin ? 'Log in' : 'Sign up';
  $('#authSwitchText').textContent = isLogin ? 'New here?' : 'Already have an account?';
  $('#authSwitch').textContent = isLogin ? 'Create an account' : 'Log in instead';
  $('#authPassword').autocomplete = isLogin ? 'current-password' : 'new-password';
  $('#authForm').reset();
  $('#authModal').classList.remove('hidden');
}

$('#authSwitch').onclick = (e) => {
  e.preventDefault();
  openAuth(state.authMode === 'login' ? 'register' : 'login');
};

$('#authForm').onsubmit = async (e) => {
  e.preventDefault();
  const username = $('#authUsername').value.trim();
  const password = $('#authPassword').value;
  const btn = $('#authSubmit');
  btn.disabled = true;
  try {
    const endpoint = state.authMode === 'login' ? '/auth/login' : '/auth/register';
    const data = await api(endpoint, {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem('wallight_token', data.token);
    renderAuth();
    loadWallpapers();
    $('#authModal').classList.add('hidden');
    toast(`Welcome, ${data.user.username}!`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
};

/* ---------------- Upload ---------------- */
function openUpload() {
  if (!state.user) { openAuth('login'); toast('Log in to upload', 'error'); return; }
  $('#uploadForm').reset();
  $('#preview').classList.add('hidden');
  $('#dropPrompt').classList.remove('hidden');
  $('#autoHint').textContent = '';
  state.file = null;
  $('#uploadModal').classList.remove('hidden');
}

$('#heroUpload').onclick = openUpload;

const dropzone = $('#dropzone');
const fileInput = $('#fileInput');

dropzone.onclick = () => fileInput.click();
dropzone.ondragover = (e) => { e.preventDefault(); dropzone.classList.add('dragover'); };
dropzone.ondragleave = () => dropzone.classList.remove('dragover');
dropzone.ondrop = (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
};
fileInput.onchange = () => { if (fileInput.files[0]) handleFile(fileInput.files[0]); };

function handleFile(file) {
  if (!file.type.startsWith('image/')) return toast('Please choose an image file', 'error');
  if (file.size > 15 * 1024 * 1024) return toast('Image must be under 15 MB', 'error');

  state.file = file;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = $('#preview');
    img.src = e.target.result;
    img.classList.remove('hidden');
    $('#dropPrompt').classList.add('hidden');

    const probe = new Image();
    probe.onload = () => {
      const isPortrait = probe.naturalHeight > probe.naturalWidth;
      $('#categoryInput').value = isPortrait ? 'mobile' : 'desktop';
      $('#autoHint').textContent = `(auto-detected: ${probe.naturalWidth}×${probe.naturalHeight})`;
    };
    probe.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

$('#uploadForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!state.file) return toast('Please choose an image', 'error');

  const btn = $('#uploadBtn');
  btn.disabled = true;
  const progress = $('#progress');
  const bar = $('#progressBar');
  progress.classList.remove('hidden');
  bar.style.width = '10%';

  const fd = new FormData();
  fd.append('image', state.file);
  fd.append('title', $('#titleInput').value.trim());
  fd.append('category', $('#categoryInput').value);
  fd.append('tags', $('#tagsInput').value);

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/wallpapers');
  xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);

  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable) bar.style.width = Math.round((ev.loaded / ev.total) * 90) + '%';
  };

  xhr.onload = () => {
    btn.disabled = false;
    progress.classList.add('hidden');
    bar.style.width = '0%';
    if (xhr.status >= 200 && xhr.status < 300) {
      $('#uploadModal').classList.add('hidden');
      toast('Wallpaper published! 🎉', 'success');
      loadWallpapers();
    } else {
      let msg = 'Upload failed';
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch (_) {}
      toast(msg, 'error');
    }
  };
  xhr.onerror = () => {
    btn.disabled = false;
    progress.classList.add('hidden');
    toast('Network error during upload', 'error');
  };
  xhr.send(fd);
};

/* ---------------- Gallery ---------------- */
async function loadWallpapers() {
  try {
    const params = new URLSearchParams();
    if (state.category !== 'all') params.set('category', state.category);
    if (state.q) params.set('q', state.q);
    const { wallpapers } = await api('/wallpapers?' + params.toString());
    renderGrid(wallpapers);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderGrid(wallpapers) {
  const grid = $('#grid');
  const empty = $('#empty');
  const hero = $('#hero');

  if (!Array.isArray(wallpapers)) return loadWallpapers();

  grid.innerHTML = '';

  if (wallpapers.length === 0) {
    empty.classList.remove('hidden');
    grid.classList.add('hidden');
    hero.classList.remove('hidden');  // show CTA when empty
    return;
  }

  empty.classList.add('hidden');
  grid.classList.remove('hidden');
  hero.classList.add('hidden');       // hide hero when gallery has content

  const fragment = document.createDocumentFragment();

  wallpapers.forEach((w) => {
    const card = document.createElement('article');
    card.className = 'card';
    const isOwner = state.user && w.uploader.id === state.user.id;

    card.innerHTML = `
      <img src="${w.url}" alt="${escapeHtml(w.title)}" loading="lazy" />
      <span class="badge">${w.category === 'mobile' ? '📱 Mobile' : '🖥️ Desktop'}</span>
      <div class="card-overlay">
        <div class="card-title">${escapeHtml(w.title)}</div>
        <div class="card-meta">by ${escapeHtml(w.uploader.username)} · ${w.downloads} downloads</div>
        <div class="card-actions">
          <button class="btn primary" data-download>⬇ Download</button>
          ${isOwner ? '<button class="btn ghost" data-delete>🗑 Delete</button>' : ''}
        </div>
      </div>
    `;

    card.querySelector('[data-download]').onclick = () => downloadWallpaper(w, card);
    const delBtn = card.querySelector('[data-delete]');
    if (delBtn) delBtn.onclick = () => deleteWallpaper(w);

    fragment.appendChild(card);
  });

  grid.appendChild(fragment);
}

async function downloadWallpaper(w, card) {
  try {
    const data = await api(`/wallpapers/${w.id}/download`, { method: 'POST' });
    const a = document.createElement('a');
    a.href = data.url;
    a.download = w.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();

    w.downloads = data.downloads;
    const meta = card.querySelector('.card-meta');
    meta.textContent = `by ${w.uploader.username} · ${w.downloads} downloads`;
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function deleteWallpaper(w) {
  if (!confirm(`Delete "${w.title}"? This cannot be undone.`)) return;
  try {
    await api(`/wallpapers/${w.id}`, { method: 'DELETE' });
    toast('Wallpaper deleted', 'success');
    loadWallpapers();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/* ---------------- Filters ---------------- */
$('#tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-cat]');
  if (!btn) return;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  state.category = btn.dataset.cat;
  loadWallpapers();
});

let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value.trim();
    loadWallpapers();
  }, 300);
});

/* ---------------- Modal closing ---------------- */
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.hasAttribute('data-close')) {
      overlay.classList.add('hidden');
    }
  });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
  }
});

/* ---------------- Boot ---------------- */
(async function init() {
  try {
    await loadMe();
    await loadWallpapers();
    console.log('🌈 Wallight ready');
  } catch (err) {
    console.error('Init failed:', err);
    toast('Cannot reach the server. Is it running on port 3000?', 'error');
  }
})();
