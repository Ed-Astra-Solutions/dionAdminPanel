# DSF Admin Panel

Manage the Dion Samuel Coaching System site (transformations, videos, banners)
and publish updates to the GitHub Pages website — without ever putting the GitHub
token in the browser.

Two pieces, split on purpose:

```
 admin.dionsamuelfitness.com          api.dionsamuelfitness.com
 ┌──────────────────────────┐  CORS   ┌──────────────────────────┐
 │  Admin UI (index.html,    │  +cookie│  EC2 backend (this repo   │
 │  on GitHub Pages)         │ ───────▶│  root, holds GH token)    │
 └──────────────────────────┘         └────────────┬─────────────┘
        static, free                                │ Git Data API (1 commit)
   only calls the API when                          ▼
      you actually edit                 dsfLandingPage repo ─▶ dionsamuelfitness.com
```

- **Frontend** (`index.html`) is static and served free from GitHub Pages. It makes
  **no requests until you edit** — it only calls the API on login/load/publish.
- **Backend** (`server.js`) runs on EC2, holds the GitHub token, and does the commit.

> This repo serves double duty: GitHub Pages publishes `index.html` (the UI) from
> the repo root, while EC2 runs `server.js` (the API). The backend never serves the
> repo directory, so nothing sensitive is exposed by either.

---

## What the API does

- `POST /api/login` / `POST /api/logout` / `GET /api/me` — cookie (JWT) session auth, rate-limited login.
- `GET  /api/data` — reads `data.json` from the website repo.
- `POST /api/publish` — accepts content + media, then makes **one atomic commit**
  (media blobs + `data.json` + regenerated `index.html`) via the GitHub Git Data API.

---

## A. Frontend — GitHub Pages (`admin.dionsamuelfitness.com`)

The UI is `index.html` at the repo root, with `CNAME` = `admin.dionsamuelfitness.com`.
It auto-targets `https://api.dionsamuelfitness.com` in production and same-origin on
localhost. **This is already set up and live** — for reference:

1. **Pages:** repo → Settings → Pages → *Deploy from a branch* → branch `main`,
   folder `/` (root).
2. **Custom domain:** reads the root `CNAME` automatically; keep "Enforce HTTPS" on.
3. **DNS:** `CNAME` record `admin` → `ed-astra-solutions.github.io`.

The panel is live at `https://admin.dionsamuelfitness.com`.

> To point the UI at a different API without editing code, set
> `window.DSF_API_BASE = 'https://your-api'` before the script (or edit the
> one-line default near the top of the script in `index.html`).

---

## B. Backend — AWS EC2 (`api.dionsamuelfitness.com`)

### Local test first
```bash
git clone https://github.com/Ed-Astra-Solutions/dionAdminPanel.git
cd dionAdminPanel
npm install
cp .env.example .env
# edit .env: SESSION_SECRET, ADMIN_USERNAME, GITHUB_TOKEN, ADMIN_ORIGIN, password
npm run hash -- 'your-password'      # paste output into ADMIN_PASSWORD_HASH
npm start                            # open http://localhost:3000 (served from /docs)
```
Strong session secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

The **GitHub token** is a fine-grained PAT with **Contents: Read and write** on
`Ed-Astra-Solutions/dsfLandingPage` only:
<https://github.com/settings/personal-access-tokens/new>

### Launch EC2
- Amazon Linux 2023 / Ubuntu 22.04, t3.micro is plenty.
- **Security group:** inbound `22` (SSH, your IP only), `80`, `443`. Do **not**
  expose port 3000 — nginx proxies to it.

### Install + run
```bash
sudo apt update
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx
sudo npm install -g pm2

git clone https://github.com/Ed-Astra-Solutions/dionAdminPanel.git
cd dionAdminPanel
npm ci --omit=dev
cp .env.example .env      # fill in real secrets; set ADMIN_ORIGIN=https://admin.dionsamuelfitness.com
npm run hash -- 'your-password'

pm2 start server.js --name dsf-admin
pm2 save
pm2 startup               # run the command it prints
```

### nginx + HTTPS for the API host
Add DNS `A` record `api` → EC2 public IP. Then:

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
sudo certbot --nginx -d api.dionsamuelfitness.com     # free TLS
```

Make sure `.env` has `NODE_ENV=production` and `TRUST_PROXY=1` so the session
cookie is issued as `Secure`.

---

## How auth works across the two domains

`admin.` and `api.` are subdomains of the same site (`dionsamuelfitness.com`), so
browser requests between them are **same-site**. The login cookie is `httpOnly`,
`Secure`, `SameSite=Lax` — sent automatically on the same-site API calls. CORS on
the backend explicitly allows the `ADMIN_ORIGIN` with credentials.

---

## Security notes

- Token lives only in `.env` on the server (`chmod 600 .env`). Never in the browser.
- Login rate-limited (10 tries / 15 min). Use a long, unique password.
- Session cookie: `httpOnly`, `SameSite=Lax`, `Secure` in production.
- Keep port 3000 closed to the internet; only nginx (80/443) is public.
- Rotate the GitHub token if exposed; revoke in GitHub settings.
- The old browser-token panel at `dionsamuelfitness.com/admin.html` is now
  redundant — delete it from the website repo once this is live.

---

## Updating content later

1. Open `https://admin.dionsamuelfitness.com`, sign in.
2. Add/reorder transformations & videos, swap banners.
3. **Publish to site** → one commit → the website redeploys in ~30–60s.
