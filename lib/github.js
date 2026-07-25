'use strict';
/**
 * GitHub Git Data API helpers.
 * Every publish is a single atomic commit: media blobs + data.json + index.html.
 * The token lives only in this process (process.env.GITHUB_TOKEN) — never in the browser.
 */

const OWNER = process.env.GITHUB_OWNER || 'Ed-Astra-Solutions';
const REPO = process.env.GITHUB_REPO || 'dsfLandingPage';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;

function token() {
  const t = process.env.GITHUB_TOKEN;
  if (!t) throw new Error('GITHUB_TOKEN is not configured on the server.');
  return t;
}

async function gh(path, opts = {}) {
  const url = path.startsWith('http') ? path : API + path;
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + token(),
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'dsf-admin-backend',
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub ${res.status} on ${path} — ${body.slice(0, 300)}`);
  }
  return res.status === 204 ? null : res.json();
}

/* ---------- HTML building (mirrors the marker contract in index.html) ---------- */

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function tfHTML(list) {
  return list
    .map((t, i) => {
      const d = [0, '.08s', '.16s'][i % 3];
      const style = d ? ` style="transition-delay:${d}"` : '';
      const sq = t.shape === 'square' ? ' sq' : '';
      return (
        `      <figure class="tf-card${sq} rv"${style}>\n` +
        `        <figure><img src="${esc(t.img)}" alt="${esc(t.alt || t.name)}" title="${esc(t.name)} - Team DSF" loading="lazy"></figure>\n` +
        `        <figcaption><b>${esc(t.name)}</b><span>${esc(t.tag || '')}</span></figcaption>\n` +
        `      </figure>`
      );
    })
    .join('\n');
}

function vidHTML(list) {
  return list
    .map((v, i) => {
      const d = [0, '.08s', '.16s'][i % 3];
      const style = d ? ` style="transition-delay:${d}"` : '';
      const wide = v.orientation === 'landscape' ? ' wide' : '';
      let media;
      if (v.type === 'youtube') {
        media =
          `<iframe src="https://www.youtube.com/embed/${esc(v.videoId)}" title="${esc(v.title)}" loading="lazy" ` +
          `referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
      } else {
        const poster = v.poster ? ` poster="${esc(v.poster)}"` : '';
        media = `<video src="${esc(v.src)}"${poster} controls preload="metadata" playsinline></video>`;
      }
      return (
        `      <figure class="vid-card${wide} rv"${style}>\n` +
        `        <div class="media">${media}</div>\n` +
        `        <figcaption><b>${esc(v.title)}</b><span>${esc(v.tag || '')}</span></figcaption>\n` +
        `      </figure>`
      );
    })
    .join('\n');
}

function injectMarkers(html, name, inner) {
  const re = new RegExp('(<!-- DSF:' + name + ':START[\\s\\S]*?-->)[\\s\\S]*?(<!-- DSF:' + name + ':END -->)');
  if (!re.test(html)) throw new Error('Marker ' + name + ' not found in index.html');
  return html.replace(re, (m, a, b) => a + '\n' + inner + '\n      ' + b);
}

function setImg(html, id, src) {
  if (!src) return html;
  const re = new RegExp('(<img id="' + id + '"[^>]*\\ssrc=")[^"]*(")');
  if (!re.test(html)) throw new Error('Image slot ' + id + ' not found in index.html');
  return html.replace(re, '$1' + src + '$2');
}

function buildIndex(html, state) {
  html = injectMarkers(html, 'TRANSFORMATIONS', tfHTML(state.transformations || []));
  html = injectMarkers(html, 'VIDEOS', vidHTML(state.videos || []));
  html = setImg(html, 'dsf-hero-img', state.banners && state.banners.hero);
  html = setImg(html, 'dsf-story-img', state.banners && state.banners.story);
  html = setImg(html, 'dsf-team-banner', state.banners && state.banners.teamBanner);
  return html;
}

/* ---------- public API ---------- */

async function getData() {
  try {
    const res = await gh(`/contents/data.json?ref=${BRANCH}`);
    return JSON.parse(Buffer.from(res.content, 'base64').toString('utf8'));
  } catch (e) {
    // No data.json yet — return an empty template.
    return { banners: { hero: '', story: '', teamBanner: '' }, transformations: [], videos: [] };
  }
}

/**
 * @param {object} state  cleaned {banners, transformations, videos}
 * @param {Array}  files  multer files: [{ fieldname: 'images/foo.jpg', buffer }]
 * @returns {string} new commit sha
 */
async function publish(state, files) {
  // 1. current tip
  const ref = await gh(`/git/ref/heads/${BRANCH}`);
  const parentSha = ref.object.sha;
  const parentCommit = await gh(`/git/commits/${parentSha}`);
  const baseTree = parentCommit.tree.sha;

  const tree = [];

  // 2. media blobs
  for (const f of files || []) {
    const sha = (
      await gh('/git/blobs', {
        method: 'POST',
        body: JSON.stringify({ content: f.buffer.toString('base64'), encoding: 'base64' }),
      })
    ).sha;
    tree.push({ path: f.fieldname, mode: '100644', type: 'blob', sha });
  }

  // 3. data.json
  const dataStr = JSON.stringify(state, null, 2) + '\n';
  tree.push({
    path: 'data.json',
    mode: '100644',
    type: 'blob',
    sha: (await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: dataStr, encoding: 'utf-8' }) })).sha,
  });

  // 4. index.html (fetch current, rebuild marker sections + banners)
  const idxRes = await gh(`/contents/index.html?ref=${BRANCH}`);
  const newIndex = buildIndex(Buffer.from(idxRes.content, 'base64').toString('utf8'), state);
  tree.push({
    path: 'index.html',
    mode: '100644',
    type: 'blob',
    sha: (await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: newIndex, encoding: 'utf-8' }) })).sha,
  });

  // 5. tree + commit + move ref
  const newTree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: baseTree, tree }) });
  const msg = `Content update via admin backend: ${(state.transformations || []).length} transformations, ${(state.videos || []).length} videos`;
  const commit = await gh('/git/commits', {
    method: 'POST',
    body: JSON.stringify({ message: msg, tree: newTree.sha, parents: [parentSha] }),
  });
  await gh(`/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
  return commit.sha;
}

module.exports = { getData, publish, buildIndex, OWNER, REPO, BRANCH };
