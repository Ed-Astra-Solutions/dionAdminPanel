'use strict';
require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');

const github = require('./lib/github');

const app = express();
const PORT = process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === 'production';

/* ---- required config sanity check ---- */
const SECRET = process.env.SESSION_SECRET;
const ADMIN_USER = process.env.ADMIN_USERNAME;
const PASS_HASH = process.env.ADMIN_PASSWORD_HASH;
const PASS_PLAIN = process.env.ADMIN_PASSWORD;
for (const [k, v] of Object.entries({ SESSION_SECRET: SECRET, ADMIN_USERNAME: ADMIN_USER, GITHUB_TOKEN: process.env.GITHUB_TOKEN })) {
  if (!v) console.warn(`[warn] ${k} is not set — the server will not work correctly until it is.`);
}
if (!PASS_HASH && !PASS_PLAIN) console.warn('[warn] Set ADMIN_PASSWORD_HASH (preferred) or ADMIN_PASSWORD.');

/* ---- behind nginx/ELB: trust the proxy so Secure cookies work ---- */
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

/* ---- security headers ---- */
app.use(
  helmet({
    // The admin UI is served from GitHub Pages and calls this API cross-origin,
    // so responses must be readable across origins.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'"],
        frameSrc: ['https://www.youtube.com'],
      },
    },
  })
);

/* ---- CORS: allow the GitHub Pages admin origin(s) to call the API with cookies ----
   ADMIN_ORIGIN is a comma-separated allowlist, e.g.
   ADMIN_ORIGIN=https://admin.dionsamuelfitness.com,http://localhost:3000 */
const ALLOWED_ORIGINS = (process.env.ADMIN_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
    res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    res.header('Access-Control-Max-Age', '600');
  }
  res.header('Vary', 'Origin');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));

const COOKIE = 'dsf_session';
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } });

/* ---- auth helpers ---- */
// admin.* and api.* are subdomains of the same site (dionsamuelfitness.com), so
// requests between them are same-site and a SameSite=Lax cookie is sent. If you ever
// serve the UI from a truly different site, set COOKIE_SAMESITE=none (requires HTTPS).
const COOKIE_SAMESITE = process.env.COOKIE_SAMESITE || 'lax';
const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN || undefined; // e.g. .dionsamuelfitness.com
function issueToken(res) {
  const t = jwt.sign({ u: ADMIN_USER }, SECRET, { expiresIn: '8h' });
  res.cookie(COOKIE, t, {
    httpOnly: true,
    secure: PROD || COOKIE_SAMESITE === 'none',
    sameSite: COOKIE_SAMESITE,
    domain: COOKIE_DOMAIN,
    maxAge: 8 * 60 * 60 * 1000,
  });
}
function requireAuth(req, res, next) {
  try {
    const t = req.cookies[COOKIE];
    if (!t) return res.status(401).json({ error: 'Not authenticated' });
    jwt.verify(t, SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Session expired' });
  }
}

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });

/* ---- routes ---- */
app.post('/api/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Missing credentials' });
  let ok = username === ADMIN_USER;
  if (ok) {
    ok = PASS_HASH ? await bcrypt.compare(password, PASS_HASH) : password === PASS_PLAIN;
  }
  if (!ok) return res.status(401).json({ error: 'Invalid username or password' });
  issueToken(res);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE, { domain: COOKIE_DOMAIN });
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: ADMIN_USER, repo: `${github.OWNER}/${github.REPO}`, branch: github.BRANCH });
});

app.get('/api/data', requireAuth, async (req, res) => {
  try {
    res.json(await github.getData());
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.post('/api/publish', requireAuth, upload.any(), async (req, res) => {
  try {
    if (!req.body.payload) return res.status(400).json({ error: 'Missing payload' });
    const state = JSON.parse(req.body.payload);
    const sha = await github.publish(state, req.files || []);
    res.json({ ok: true, commit: sha, short: sha.slice(0, 7) });
  } catch (e) {
    console.error('[publish]', e.message);
    res.status(502).json({ error: e.message });
  }
});

/* ---- admin UI for local dev only (production UI is served by GitHub Pages).
   Serve just index.html — NOT the whole dir, so .env and source are never exposed. ---- */
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large (max 60 MB).' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

app.listen(PORT, () => console.log(`DSF admin backend listening on :${PORT} (${PROD ? 'production' : 'dev'})`));
