# Dion Samuel — Admin Panel

Manage the Dion Samuel Coaching System website (transformations, videos, banners)
and publish updates to it — without ever putting the GitHub token in the browser.

## Repository layout

```
dionAdminPanel/
├── docs/      → static admin UI, served free by GitHub Pages (branch deploy)
│   ├── index.html         the panel (login + editor)
│   └── CNAME              admin.dionsamuelfitness.com
└── server/    → the API backend, runs on AWS EC2 (holds the GitHub token)
    ├── server.js
    ├── lib/github.js      GitHub commit logic + input validation
    ├── scripts/hash-password.js
    ├── package.json
    ├── .env.example
    └── .gitignore
```

> The admin UI folder is named `docs/` because GitHub Pages "deploy from a branch"
> can only serve the repo root or a `/docs` folder. (It's still the "admin" panel —
> just the Pages-required folder name.)

The three concerns of the product live in three places:

| Piece         | What it is                        | Where it lives                                   |
|---------------|-----------------------------------|--------------------------------------------------|
| **Front-end** | the public marketing website      | separate repo `dsfLandingPage` → dionsamuelfitness.com |
| **admin**     | the admin panel UI (this `docs/`) | GitHub Pages → admin.dionsamuelfitness.com        |
| **server**    | the API (this `server/`)          | AWS EC2 → api.dionsamuelfitness.com               |

```
 admin.dionsamuelfitness.com          api.dionsamuelfitness.com
 ┌──────────────────────────┐  CORS   ┌──────────────────────────┐
 │  docs/  (GitHub Pages)    │  +cookie│  server/  (EC2, GH token) │
 └──────────────────────────┘ ───────▶└────────────┬─────────────┘
   static; only calls the API                       │ Git Data API (1 commit)
     when you actually edit                          ▼
                                        dsfLandingPage ─▶ dionsamuelfitness.com
```

---

## docs/ — GitHub Pages (`admin.dionsamuelfitness.com`)

Static; served by GitHub Pages straight from the `docs/` folder on `main`. Any push
that changes `docs/` redeploys automatically. The UI targets
`https://api.dionsamuelfitness.com` in production and same-origin on localhost.

- **Pages source:** *Deploy from a branch* → `main` / `/docs`.
- **Custom domain:** `docs/CNAME` keeps `admin.dionsamuelfitness.com`; keep
  "Enforce HTTPS" on.
- **DNS:** `CNAME` record `admin` → `ed-astra-solutions.github.io`.

> To point the UI at a different API without editing code, set
> `window.DSF_API_BASE = 'https://your-api'` before the script, or edit the
> one-line default near the top of the script in `docs/index.html`.

> Prefer an `admin/` folder name? That requires the GitHub Actions Pages deploy,
> which needs the org's Actions billing to be active. This branch-deploy setup
> avoids Actions entirely.

---

## server/ — AWS EC2 (`api.dionsamuelfitness.com`)

### API

- `POST /api/login` · `POST /api/logout` · `GET /api/me` — cookie (JWT) session auth, rate-limited login.
- `GET  /api/data` — reads `data.json` from the website repo.
- `POST /api/publish` — validates input, then makes **one atomic commit** (media
  blobs + `data.json` + regenerated `index.html`) via the GitHub Git Data API.

### Local test
```bash
git clone https://github.com/Ed-Astra-Solutions/dionAdminPanel.git
cd dionAdminPanel/server
npm install
cp .env.example .env
# edit .env: SESSION_SECRET, ADMIN_USERNAME, GITHUB_TOKEN, ADMIN_ORIGIN, password
npm run hash -- 'your-password'      # paste output into ADMIN_PASSWORD_HASH
npm start                            # http://localhost:3000 (serves ../docs/index.html)
```
Strong session secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

The **GitHub token** is a fine-grained PAT with **Contents: Read and write** on
`Ed-Astra-Solutions/dsfLandingPage` only:
<https://github.com/settings/personal-access-tokens/new>

### Deploy to EC2
- Launch Amazon Linux 2023 / Ubuntu 22.04 (t3.micro). Security group inbound:
  `22` (SSH, your IP), `80`, `443`. **Do not** expose port 3000 — nginx proxies it.

```bash
sudo apt update
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx
sudo npm install -g pm2

git clone https://github.com/Ed-Astra-Solutions/dionAdminPanel.git
cd dionAdminPanel/server
npm ci --omit=dev
cp .env.example .env      # real secrets; ADMIN_ORIGIN=https://admin.dionsamuelfitness.com
npm run hash -- 'your-password'

pm2 start server.js --name dsf-admin
pm2 save
pm2 startup               # run the command it prints
```

nginx + HTTPS (DNS `A` record `api` → EC2 IP):
```nginx
# /etc/nginx/sites-available/dsf-api
server {
    server_name api.dionsamuelfitness.com;
    client_max_body_size 60M;          # allow video uploads
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/dsf-api /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d api.dionsamuelfitness.com
```
Set `NODE_ENV=production` and `TRUST_PROXY=1` in `.env` so the session cookie is `Secure`.

---

## Security model

- **Token** lives only in `server/.env` (`chmod 600 .env`), never in the browser.
- **Auth:** login is bcrypt-checked and constant-time (no username enumeration),
  rate-limited (10/15 min). Session = `httpOnly`, `Secure`, `SameSite=Lax` JWT cookie (8h).
  `admin.*`→`api.*` is same-site, so the cookie flows; CORS allows only `ADMIN_ORIGIN`.
- **Publish input is validated server-side:** upload paths are restricted to
  `images/` and `media/` with no path traversal; YouTube IDs, image paths, and
  enum fields are checked before anything is committed. Output is HTML-escaped.
- Backend serves only the admin file for local dev — never a directory — so `.env`
  and source are never exposed. In production port 3000 stays private behind nginx.
- The old browser-token panel at `dionsamuelfitness.com/admin.html` is redundant now.

---

## Updating content later

1. Open `https://admin.dionsamuelfitness.com`, sign in.
2. Add/reorder transformations & videos, swap banners.
3. **Publish to site** → one commit → the website redeploys in ~30–60s.
