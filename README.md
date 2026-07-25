# DSF Admin Backend

A small authenticated Node/Express backend for managing the Dion Samuel Coaching
System site. It holds the GitHub token **server-side** and commits content updates
(transformations, videos, banners) to the GitHub Pages repo. The admin panel is
served from this backend behind a username/password login — **no token ever
touches the browser.**

```
Browser (login) ──▶ EC2 backend (holds token) ──▶ GitHub repo ──▶ GitHub Pages
```

The public website itself stays on GitHub Pages. This backend only publishes to it.

---

## What it does

- `POST /api/login` / `POST /api/logout` / `GET /api/me` — cookie (JWT) session auth, rate-limited login.
- `GET  /api/data` — reads `data.json` from the repo.
- `POST /api/publish` — accepts content + media, then makes **one atomic commit**
  (media blobs + `data.json` + regenerated `index.html`) via the GitHub Git Data API.
- Serves the admin UI at `/` (from `public/admin.html`).

---

## 1. Local test

```bash
git clone https://github.com/Ed-Astra-Solutions/dionAdminPanel.git
cd dionAdminPanel
npm install
cp .env.example .env
# edit .env: set SESSION_SECRET, ADMIN_USERNAME, GITHUB_TOKEN, and a password
npm run hash -- 'your-password'      # paste output into ADMIN_PASSWORD_HASH
npm start
# open http://localhost:3000
```

Generate a strong session secret:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

The **GitHub token** must be a fine-grained PAT with **Contents: Read and write**
on `Ed-Astra-Solutions/dsfLandingPage` only:
<https://github.com/settings/personal-access-tokens/new>

---

## 2. Deploy to AWS EC2

### Launch
- Amazon Linux 2023 or Ubuntu 22.04, t3.micro is plenty.
- **Security group:** allow inbound `22` (SSH, your IP only), `80`, and `443`.
  Do **not** expose port 3000 publicly — nginx will proxy to it.

### Install Node + pm2 (Ubuntu shown)
```bash
sudo apt update
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx
sudo npm install -g pm2
```

### Get the code onto the box
Clone this repo (it's independent of the website):
```bash
git clone https://github.com/Ed-Astra-Solutions/dionAdminPanel.git
cd dionAdminPanel
npm ci --omit=dev
cp .env.example .env  # then edit .env with real secrets (see step 1)
npm run hash -- 'your-password'
```
> Private repo? Use a deploy key or a fine-grained PAT to clone on the box.

### Run under pm2
```bash
pm2 start server.js --name dsf-admin
pm2 save
pm2 startup            # run the command it prints, to survive reboots
```

### nginx reverse proxy + HTTPS
Point a subdomain (e.g. `admin.dionsamuelfitness.com`) at the EC2 public IP with an
A record. Then:

```nginx
# /etc/nginx/sites-available/dsf-admin  (Ubuntu)
server {
    server_name admin.dionsamuelfitness.com;
    client_max_body_size 60M;      # allow video uploads
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/dsf-admin /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d admin.dionsamuelfitness.com   # free TLS + auto-redirect to https
```

Make sure `.env` has `NODE_ENV=production` and `TRUST_PROXY=1` so the auth cookie
is issued as `Secure`.

Open `https://admin.dionsamuelfitness.com`, log in, and publish.

---

## Security notes

- The token is only in `.env` on the server (mode `600` recommended: `chmod 600 .env`).
- Login is rate-limited (10 tries / 15 min). Use a long, unique password.
- Session cookie is `httpOnly`, `SameSite=Lax`, and `Secure` in production.
- Keep port 3000 closed to the internet; only nginx (80/443) is public.
- Rotate the GitHub token if it's ever exposed; revoke in GitHub settings.
- The old browser-token panel at `dionsamuelfitness.com/admin.html` is now
  redundant — you can delete that file from the Pages repo once this is live.

---

## Updating content later

1. Go to your admin URL, sign in.
2. Add/reorder transformations & videos, swap banners.
3. **Publish to site** → one commit → GitHub Pages redeploys in ~30–60s.
