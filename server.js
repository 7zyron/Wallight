const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'wallight-secret-change-me';

/* ============== AUTO STORAGE ============== */
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(ROOT, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'db.json');

function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify({ users: [], wallpapers: [] }, null, 2));
    }
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return { users: parsed.users || [], wallpapers: parsed.wallpapers || [] };
  } catch (e) {
    console.error('⚠️  DB read failed, starting fresh:', e.message);
    return { users: [], wallpapers: [] };
  }
}
let db = loadDB();

function saveDB() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* ============== FILE UPLOAD ============== */
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  }
});

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG, WEBP, GIF or AVIF images are allowed'));
  }
});

/* ============== MIDDLEWARE ============== */
app.use(express.json());

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please log in first' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.users.find(u => u.id === payload.id);
    if (!user) return res.status(401).json({ error: 'User no longer exists' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

const publicUser = (u) => ({ id: u.id, username: u.username, createdAt: u.createdAt });
const signToken = (u) => jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '7d' });

/* ============== HEALTH CHECK ============== */
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    users: db.users.length,
    wallpapers: db.wallpapers.length,
    time: new Date().toISOString()
  });
});

/* ============== AUTH ROUTES ============== */
app.post('/api/auth/register', async (req, res) => {
  try {
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username))
      return res.status(400).json({ error: 'Username must be 3–20 letters, numbers or underscores' });
    if (password.length < 6)
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase()))
      return res.status(409).json({ error: 'That username is already taken' });

    const user = {
      id: crypto.randomUUID(),
      username,
      passwordHash: await bcrypt.hash(password, 10),
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
    saveDB();
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';
    const user = db.users.find(u => u.username.toLowerCase() === username.toLowerCase());
    if (!user || !(await bcrypt.compare(password, user.passwordHash)))
      return res.status(401).json({ error: 'Wrong username or password' });
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', auth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

/* ============== WALLPAPER ROUTES ============== */
app.get('/api/wallpapers', (req, res) => {
  const { category, q, sort } = req.query;
  let list = [...db.wallpapers];

  if (category && ['mobile', 'desktop'].includes(category))
    list = list.filter(w => w.category === category);

  if (q) {
    const term = String(q).toLowerCase();
    list = list.filter(w =>
      w.title.toLowerCase().includes(term) ||
      w.tags.some(t => t.includes(term)) ||
      w.uploader.username.toLowerCase().includes(term)
    );
  }

  if (sort === 'popular') list.sort((a, b) => b.downloads - a.downloads);
  else list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  res.json({ wallpapers: list, total: list.length });
});

app.post('/api/wallpapers', auth, upload.single('image'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Please choose an image file' });

    const title = (req.body.title || '').trim().slice(0, 80) || 'Untitled';
    let category = String(req.body.category || 'desktop').toLowerCase();
    if (!['mobile', 'desktop'].includes(category)) category = 'desktop';

    const tags = String(req.body.tags || '')
      .split(',')
      .map(t => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 8);

    const wallpaper = {
      id: crypto.randomUUID(),
      title,
      category,
      tags,
      filename: req.file.filename,
      url: '/uploads/' + req.file.filename,
      size: req.file.size,
      mime: req.file.mimetype,
      uploader: { id: req.user.id, username: req.user.username },
      downloads: 0,
      createdAt: new Date().toISOString()
    };

    db.wallpapers.unshift(wallpaper);
    saveDB();
    res.status(201).json(wallpaper);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Upload failed' });
  }
});

app.post('/api/wallpapers/:id/download', (req, res) => {
  const w = db.wallpapers.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: 'Wallpaper not found' });
  w.downloads += 1;
  saveDB();
  res.json({ url: w.url, filename: w.filename, downloads: w.downloads });
});

app.delete('/api/wallpapers/:id', auth, (req, res) => {
  const idx = db.wallpapers.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Wallpaper not found' });
  if (db.wallpapers[idx].uploader.id !== req.user.id)
    return res.status(403).json({ error: 'You can only delete your own uploads' });

  const [removed] = db.wallpapers.splice(idx, 1);
  const filePath = path.join(UPLOAD_DIR, removed.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  saveDB();
  res.json({ ok: true });
});

/* ============== API 404 (before static) ============== */
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

/* ============== STATIC + SPA FALLBACK ============== */
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));
app.use(express.static(path.join(ROOT, 'public')));
app.get('*', (_req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));

/* ============== ERROR HANDLER ============== */
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError)
    return res.status(400).json({ error: err.message });
  console.error('Unhandled error:', err);
  res.status(400).json({ error: err.message || 'Something went wrong' });
});

/* ============== START ============== */
app.listen(PORT, () => {
  console.log('\n  🌈 Wallight is live!');
  console.log(`  ➜  Open in browser:  http://localhost:${PORT}`);
  console.log(`  ➜  Health check:     http://localhost:${PORT}/api/health`);
  console.log(`  ➜  Data file:        ${DB_FILE}`);
  console.log(`  ➜  Uploads folder:   ${UPLOAD_DIR}\n`);
});
