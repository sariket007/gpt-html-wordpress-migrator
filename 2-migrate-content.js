import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as cheerio from 'cheerio';
import mime from 'mime-types';
import 'dotenv/config';
import { resolveSourceDist, cssVarNameForAsset } from './lib/dist-source.js';

const cfg = JSON.parse(fs.readFileSync(path.resolve('migration.config.json'), 'utf-8'));
const args = process.argv.slice(2);
const IS_UPDATE = args.includes('--update');
const IS_DRY_RUN = args.includes('--dry-run');
const RESET_CHROME = args.includes('--reset-chrome');

const SRC = resolveSourceDist();
const WP = (process.env.WP_SITE_URL || '').replace(/\/$/, '');
if (!WP) throw new Error('WP_SITE_URL is required in .env');

const SITE_HOST = new URL(WP).hostname.replace(/[^a-z0-9.-]/gi, '_');
const MANIFEST_PATH = path.resolve('.media-manifest.' + SITE_HOST + '.json');
const SYNC_STATE_PATH = path.resolve('.sync-state.' + SITE_HOST + '.json');
const AUTH = 'Basic ' + Buffer.from((process.env.WP_USERNAME || '') + ':' + (process.env.WP_APP_PASSWORD || '').replace(/\s+/g, '')).toString('base64');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const toRootRelative = (u) => { try { return new URL(u).pathname; } catch { return u; } };

async function wpFetch(ep, opt = {}, ns = '/wp-json/wp/v2') {
  const res = await fetch(WP + ns + ep, { ...opt, headers: { Authorization: AUTH, ...(opt.headers || {}) } });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error('WP ' + res.status + ' ' + ep + ': ' + text.slice(0, 300));
  return data;
}

async function ensureTerm(tax, name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const ex = await wpFetch(tax + '?slug=' + encodeURIComponent(slug));
  if (Array.isArray(ex) && ex.length) return ex[0].id;
  if (IS_DRY_RUN) return 0;
  return (await wpFetch(tax, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, slug }) })).id;
}

async function findBySlug(ep, slug) {
  const ex = await wpFetch(ep + '?slug=' + encodeURIComponent(slug) + '&status=any&context=edit');
  return Array.isArray(ex) && ex.length ? ex[0] : null;
}

async function upsertPost(ep, slug, payload, existing = null) {
  const target = existing || (await findBySlug(ep, slug));
  return wpFetch(target ? ep + '/' + target.id : ep, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, slug, status: 'publish' }),
  });
}

function rewriteHtmlUrls(html, mediaMap) {
  let out = html;
  for (const [oldPath, media] of [...mediaMap.entries()].sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(oldPath).join(media.path);
  }
  for (const dir of cfg.packageDirs) {
    out = out.replace(new RegExp('href=([\x27"])\\/' + dir + '\\/?(#[^\x27"]*)?([\x27"])', 'g'), 'href=$1/packages/' + dir + '/$2$3');
  }
  out = out.replace(/href=(['"])\/(lineup|experience|faqs)\/?(#[^'"]*)?(['"])/g, 'href=$1/$2/$3$4');
  out = out.replace(/href=(['"])\/(#[^'"]*)?(['"])/g, 'href=$1/$2$3');
  return out;
}

const titleCase = (s) => (s || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();

function makeUniqueName(raw, used) {
  const base = (raw || 'Content Section').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Content Section';
  if (!used.has(base)) { used.add(base); return base; }
  let i = 2; while (used.has(base + ' ' + i)) i++;
  const n = base + ' ' + i; used.add(n); return n;
}

function deriveBlockName($, $el, used, fallback) {
  const cand = $el.find('h1,h2,h3').first().text().trim() || $el.attr('aria-label') || titleCase($el.attr('id')) || titleCase(($el.attr('class') || '').trim().split(/\s+/)[0]) || fallback;
  return makeUniqueName(cand, used);
}

function buildHtmlBlock(name, html) {
  const serialized = '<!-- wp:html ' + JSON.stringify({ metadata: { name } }) + ' -->\n' + html.trim() + '\n<!-- /wp:html -->';
  return { name, hash: sha256(serialized), serialized };
}

function buildGroupBlock(tag, id, cls, name, inner) {
  const attrs = {};
  if (tag && tag !== 'div') attrs.tagName = tag;
  attrs.metadata = { name };
  if (cls) attrs.className = cls;
  attrs.layout = { type: 'default' };
  const idAttr = id ? ' id="' + id + '"' : '';
  const clsAttr = ' class="wp-block-group' + (cls ? ' ' + cls : '') + '"';
  return '<!-- wp:group ' + JSON.stringify(attrs) + ' -->\n<' + tag + idAttr + clsAttr + '>\n' + inner + '\n</' + tag + '>\n<!-- /wp:group -->';
}

function isStructuralWrapper($, $el) {
  const tag = ($el[0]?.tagName || '').toLowerCase();
  if (Object.keys($el.attr() || {}).some((k) => k.startsWith('data-'))) return false;
  const kids = $el.children().toArray();
  if (kids.length < 2) return false;
  if (tag === 'section') return kids.filter((c) => (c.tagName || '').toLowerCase() === 'section').length >= 2;
  if (tag === 'div') {
    const major = kids.filter((c) => {
      const t = (c.tagName || '').toLowerCase();
      return t === 'section' || t === 'article' || /\b(oracle-story|oracle-venue-pair|faq-groups|performer-stage)\b/.test($(c).attr('class') || '') || $(c).attr('id') === 'lineup-roster';
    });
    return major.length >= 2 || kids.some((c) => $(c).attr('id') === 'lineup-roster' || $(c).hasClass('faq-groups'));
  }
  return false;
}

const isMajor = ($, el) => {
  const t = (el.tagName || '').toLowerCase();
  return t === 'section' || t === 'article' || t === 'nav' || /\b(oracle-story|oracle-venue-pair|faq-groups|performer-stage)\b/.test($(el).attr('class') || '') || $(el).attr('id') === 'lineup-roster';
};

function splitContainer($, $container, mediaMap, used, leafBlocks) {
  const pieces = [];
  let minor = [];
  const flush = () => {
    if (!minor.length) return;
    const label = deriveBlockName($, $(minor[0]), used, 'Section Intro');
    const blk = buildHtmlBlock(label, minor.map((n) => rewriteHtmlUrls($.html(n), mediaMap)).join('\n'));
    leafBlocks.push(blk); pieces.push(blk.serialized); minor = [];
  };
  for (const child of $container.children().toArray()) {
    const $c = $(child);
    if (isStructuralWrapper($, $c)) {
      flush();
      const tag = (child.tagName || 'div').toLowerCase();
      const id = ($c.attr('id') || '').trim(), cls = ($c.attr('class') || '').trim();
      const gName = makeUniqueName(titleCase(id) || titleCase(cls.split(/\s+/).find((x) => x !== 'wrap') || 'Section Group'), used);
      pieces.push(buildGroupBlock(tag, id, cls, gName, splitContainer($, $c, mediaMap, used, leafBlocks)));
    } else if (isMajor($, child) || $container.is('main')) {
      flush();
      const blk = buildHtmlBlock(deriveBlockName($, $c, used, 'Content Section'), rewriteHtmlUrls($.html(child), mediaMap));
      leafBlocks.push(blk); pieces.push(blk.serialized);
    } else {
      minor.push(child);
    }
  }
  flush();
  return pieces.join('\n\n');
}

function parsePageIntoBlocks(filePath, mediaMap) {
  if (!fs.existsSync(filePath)) return { fullContent: '', leafBlocks: [] };
  const $ = cheerio.load(fs.readFileSync(filePath, 'utf-8'));
  const $root = $('main').first().length ? $('main').first() : $('body');
  $root.find('[data-gallery]').each((_, el) => {
    try {
      const items = JSON.parse($(el).attr('data-gallery') || '[]');
      const optimized = items.map((item) => {
        const m = mediaMap.get(item.src);
        if (!m) return item;
        return { ...item, src: item.map ? m.path : (m.largePath || m.path) };
      });
      $(el).attr('data-gallery', JSON.stringify(optimized));
    } catch {
      // Keep original attribute if malformed
    }
  });
  const leafBlocks = [];
  const fullContent = splitContainer($, $root, mediaMap, new Set(), leafBlocks);
  return { fullContent, leafBlocks };
}

function patchLiveBlocks(liveRaw, changedBlocks) {
  let updated = liveRaw;
  const patchedNames = [], missingNames = [];
  for (const blk of changedBlocks) {
    const esc = JSON.stringify({ metadata: { name: blk.name } }).replace(/[.*+?^{}()$|[\]\\]/g, '\\$&');
    const re = new RegExp('<!-- wp:html ' + esc + ' -->[\\s\\S]*?<!-- \\/wp:html -->');
    if (re.test(updated)) { updated = updated.replace(re, () => blk.serialized); patchedNames.push(blk.name); }
    else missingNames.push(blk.name);
  }
  return { updated, patchedNames, missingNames };
}

// 1. Upload ALL images -> WP Media Library (MD5 dedup, root-relative /wp-content/uploads/...)
const manifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8')) : {};
const syncState = fs.existsSync(SYNC_STATE_PATH) ? JSON.parse(fs.readFileSync(SYNC_STATE_PATH, 'utf-8')) : { pages: {}, packages: {}, performers: {}, faqs: {}, cssVarsHash: '' };
const mediaMap = new Map(), cssImageVars = {};

async function walk(d) {
  if (!fs.existsSync(d)) return [];
  const out = [];
  for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(f))); else out.push(f);
  }
  return out;
}

let uploadedCount = 0, cachedCount = 0;
for (const fp of await walk(path.join(SRC, 'assets'))) {
  if (!/\.(webp|jpg|jpeg|png|gif|avif|svg)$/i.test(fp)) continue;
  const rel = '/' + path.relative(SRC, fp).split(path.sep).join('/');
  const buf = await fs.promises.readFile(fp);
  const hash = crypto.createHash('md5').update(buf).digest('hex');

  if (manifest[hash]) {
    const relPath = manifest[hash].path || toRootRelative(manifest[hash].url);
    manifest[hash].path = relPath;
    mediaMap.set(rel, manifest[hash]);
    cssImageVars[cssVarNameForAsset(rel)] = relPath;
    cachedCount++;
    continue;
  }
  if (IS_DRY_RUN) {
    const mock = '/wp-content/uploads/dry-run/' + path.basename(fp);
    mediaMap.set(rel, { id: 0, path: mock });
    cssImageVars[cssVarNameForAsset(rel)] = mock;
    console.log('[DRY-RUN Media]', rel);
    uploadedCount++;
    continue;
  }
  try {
    const up = await wpFetch('/media', {
      method: 'POST',
      headers: { 'Content-Disposition': 'attachment; filename="' + path.basename(fp) + '"', 'Content-Type': mime.lookup(fp) || 'application/octet-stream' },
      body: buf,
    });
    const relPath = toRootRelative(up.source_url);
    const largeUrl = up.media_details?.sizes?.large?.source_url || up.source_url;
    manifest[hash] = { id: up.id, path: relPath, largePath: toRootRelative(largeUrl) };
    mediaMap.set(rel, manifest[hash]);
    cssImageVars[cssVarNameForAsset(rel)] = relPath;
    uploadedCount++;
    console.log('[Media Uploaded]', rel, '->', relPath);
  } catch (e) { console.warn('[Media Skip]', path.basename(fp), e.message); }
}

const missingLarge = Object.values(manifest).filter((m) => m.id > 0 && !m.largePath);
if (missingLarge.length) {
  for (let i = 0; i < missingLarge.length; i += 100) {
    const batch = missingLarge.slice(i, i + 100);
    const ids = batch.map((m) => m.id).join(',');
    const items = await wpFetch('/media?include=' + ids + '&per_page=100');
    const byId = new Map(items.map((it) => [it.id, it]));
    for (const entry of batch) {
      const remote = byId.get(entry.id);
      const largeUrl = remote?.media_details?.sizes?.large?.source_url || remote?.source_url;
      entry.largePath = largeUrl ? toRootRelative(largeUrl) : (entry.path || toRootRelative(entry.url || ''));
    }
  }
  console.log('[Media Variants] Resolved WP large WebP URLs for', missingLarge.length, 'existing attachments.');
}

if (!IS_DRY_RUN) fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
console.log('[Media Summary] New:', uploadedCount, '| Cached:', cachedCount);

const cssVarsHash = sha256(JSON.stringify(cssImageVars));
if (cssVarsHash !== syncState.cssVarsHash || !IS_UPDATE) {
  if (IS_DRY_RUN) console.log('[DRY-RUN CSS Vars]', Object.keys(cssImageVars).length, 'variables');
  else {
    await wpFetch('/css-assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vars: cssImageVars }) }, '/wp-json/fnl/v1');
    syncState.cssVarsHash = cssVarsHash;
    console.log('[CSS Vars] Synced', Object.keys(cssImageVars).length, 'root-relative CSS image variables.');
  }
}

// 2. Sync Pages & Package Detail CPTs (Full or Surgical Block-Only Patch)
async function syncSegmentedEntity(endpoint, bucket, slug, title, filePath, extra = {}) {
  const { fullContent, leafBlocks } = parsePageIntoBlocks(filePath, mediaMap);
  const newHashMap = Object.fromEntries(leafBlocks.map((b) => [b.name, b.hash]));
  const prevHashMap = syncState[bucket][slug] || {};
  const changedBlocks = leafBlocks.filter((b) => prevHashMap[b.name] !== b.hash);
  const removedNames = Object.keys(prevHashMap).filter((n) => !newHashMap[n]);

  if (IS_UPDATE && changedBlocks.length === 0 && removedNames.length === 0) {
    console.log('[SKIP]', bucket + '/' + slug, '— 0 blocks changed.');
    return null;
  }

  const existing = await findBySlug(endpoint, slug);
  if (IS_UPDATE && existing && removedNames.length === 0 && changedBlocks.length < leafBlocks.length) {
    const { updated, patchedNames, missingNames } = patchLiveBlocks(existing.content?.raw || '', changedBlocks);
    if (missingNames.length === 0 && patchedNames.length > 0) {
      if (IS_DRY_RUN) { console.log('[DRY-RUN Surgical Patch]', bucket + '/' + slug, '->', patchedNames.join(', ')); return existing; }
      const saved = await upsertPost(endpoint, slug, { title, content: updated, ...extra }, existing);
      syncState[bucket][slug] = newHashMap;
      console.log('[Patched Blocks]', bucket + '/' + slug, '-> updated ONLY:', patchedNames.join(', '));
      return saved;
    }
  }
  if (IS_DRY_RUN) { console.log('[DRY-RUN Full Sync]', bucket + '/' + slug, '(' + leafBlocks.length + ' named blocks)'); return existing; }
  const saved = await upsertPost(endpoint, slug, { title, content: fullContent, ...extra }, existing);
  syncState[bucket][slug] = newHashMap;
  console.log('[Synced]', bucket + '/' + slug, '(' + leafBlocks.length + ' named blocks)');
  return saved;
}

let homePageId = 0;
for (const p of [
  { slug: 'packages', title: 'Packages', file: 'index.html' },
  { slug: 'lineup', title: 'Lineup', file: 'lineup/index.html' },
  { slug: 'experience', title: 'Experience', file: 'experience/index.html' },
  { slug: 'faqs', title: 'FAQs', file: 'faqs/index.html' },
]) {
  const res = await syncSegmentedEntity('/pages', 'pages', p.slug, p.title, path.join(SRC, p.file));
  if (p.slug === 'packages' && res?.id) homePageId = res.id;
}

for (let i = 0; i < cfg.packageDirs.length; i++) {
  const dir = cfg.packageDirs[i], fp = path.join(SRC, dir, 'index.html');
  if (!fs.existsSync(fp)) continue;
  const $ = cheerio.load(fs.readFileSync(fp, 'utf-8'));
  const title = $('main h1').first().text().trim() || titleCase(dir);
  const firstImg = $('main img[src*="/assets/"]').first().attr('src');
  const catId = await ensureTerm('/package_category', (dir === 'desert-oracle' || dir === 'paradise-club') ? 'Group Packages' : 'Weekend Packages');
  await syncSegmentedEntity('/package', 'packages', dir, title, fp, {
    featured_media: firstImg && mediaMap.has(firstImg) ? mediaMap.get(firstImg).id : 0,
    package_category: catId ? [catId] : [], menu_order: i + 1,
  });
}

// 3. Sync Performer CPT (54 Performers across 5 Stages, tm_attractions ready)
const linPath = path.join(SRC, 'lineup/index.html');
if (fs.existsSync(linPath)) {
  const $ = cheerio.load(fs.readFileSync(linPath, 'utf-8'));
  let upd = 0, skp = 0;
  for (const sec of $('main section.performer-stage').toArray()) {
    const $s = $(sec), stage = $s.find('h2').first().text().trim() || 'Featured';
    const catId = await ensureTerm(cfg.lineupTaxEndpoint, stage);
    for (const card of $s.find('article, li, .roster-card').toArray()) {
      const $c = $(card), src = $c.find('img').first().attr('src') || '';
      if (!src.includes('/performers/')) continue;
      const name = $c.find('h3,h4,.name').first().text().trim();
      if (!name) continue;
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const bio = $c.find('p').first().text().trim(), m = mediaMap.get(src);
      const sig = sha256(name + '|' + bio + '|' + (m ? m.id : 0) + '|' + stage);
      if (IS_UPDATE && syncState.performers[slug] === sig) { skp++; continue; }
      if (!IS_DRY_RUN) {
        const payload = { title: name, content: bio, featured_media: m ? m.id : 0 };
        if (cfg.lineupTaxEndpoint === '/performer_category' && catId) payload.performer_category = [catId];
        await upsertPost(cfg.lineupCptEndpoint, slug, payload);
        syncState.performers[slug] = sig;
      }
      upd++;
    }
  }
  console.log('[Performer CPT] Updated:', upd, '| Skipped:', skp);
}

// 4. Sync FAQ CPT (47 FAQs across 9 Categories — Admin storage only)
const faqPath = path.join(SRC, 'faqs/index.html');
if (fs.existsSync(faqPath)) {
  const $ = cheerio.load(fs.readFileSync(faqPath, 'utf-8'));
  let upd = 0, skp = 0;
  for (const h2 of $('main h2[id]').toArray()) {
    const $h2 = $(h2), catName = $h2.text().trim(), dets = $h2.closest('section').find('details').toArray();
    if (!dets.length) continue;
    const catId = await ensureTerm('/faq_category', catName);
    for (let i = 0; i < dets.length; i++) {
      const $d = $(dets[i]), q = $d.find('summary').first().text().trim();
      const a = rewriteHtmlUrls($d.clone().children('summary').remove().end().html()?.trim() || '', mediaMap);
      if (!q) continue;
      const slug = q.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
      const sig = sha256(q + '|' + a + '|' + catName);
      if (IS_UPDATE && syncState.faqs[slug] === sig) { skp++; continue; }
      if (!IS_DRY_RUN) {
        await upsertPost('/faq', slug, { title: q, content: a, menu_order: i + 1, faq_category: catId ? [catId] : [] });
        syncState.faqs[slug] = sig;
      }
      upd++;
    }
  }
  console.log('[FAQ CPT] Updated:', upd, '| Skipped:', skp);
}

// 5. Bootstrap Dynamic Header Logo, 4 Menus & 5 Footer Widgets (Module 1 Only)
if (!cfg.skipChromeBootstrap && (!IS_UPDATE || RESET_CHROME)) {
  const $ = cheerio.load(fs.readFileSync(path.join(SRC, 'index.html'), 'utf-8'));
  const norm = (h) => { h = (h || '#').trim(); for (const d of cfg.packageDirs) { if (h === '/' + d || h === '/' + d + '/') return '/packages/' + d + '/'; } return h; };
  const txt = ($el) => $el.clone().find('.sr-only').remove().end().text().trim();
  const linksOf = (el) => el ? $(el).find('a').toArray().map((a) => ({ title: txt($(a)), url: norm($(a).attr('href')) })).filter((x) => x.title) : [];

  const primary = linksOf($('body > header nav').first()[0]);
  const fNavs = $('body > footer nav').toArray();
  const explore = linksOf(fNavs[0]);
  const social = linksOf(fNavs[1]);
  const policies = linksOf(fNavs[2]);

  const logo = mediaMap.get('/assets/shopify-fear-laughing-logo.webp') || mediaMap.get('/assets/fear-laughing-wordmark.webp');
  const venue = mediaMap.get('/assets/virgin-hotels-las-vegas-mark.png');
  const brandHtml =
    (logo ? '<p><img src="' + logo.path + '" alt="Fear &amp; Laughing" class="fnl-footer-logo" width="180" loading="lazy"></p>' : '<p><strong>Fear &amp; Laughing</strong></p>') +
    (venue ? '<p><img src="' + venue.path + '" alt="Virgin Hotels Las Vegas" class="fnl-footer-venue" width="140" loading="lazy"></p>' : '') +
    '<p class="fnl-footer-dates">June 4&ndash;6, 2027 &middot; Las Vegas &middot; 21+</p>';
  const legalHtml = '<p>&copy; ' + new Date().getFullYear() + ' Fear &amp; Laughing in Las Vegas. All rights reserved.</p>';

  if (IS_DRY_RUN) {
    console.log('[DRY-RUN Chrome] Would bootstrap Customizer logo, 4 WP menus, 5 footer widgets, and homepage.');
  } else {
    const res = await wpFetch('/bootstrap-chrome', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        force: RESET_CHROME, logo_id: logo ? logo.id : 0, front_page_id: homePageId,
        menus: { primary: primary.length ? primary : explore, explore, social, policies },
        footer_brand_html: brandHtml, footer_legal_html: legalHtml,
      }),
    }, '/wp-json/fnl/v1');
    console.log('[Chrome Bootstrap]', res.status, res.message || '');
  }
}

if (!IS_DRY_RUN) fs.writeFileSync(SYNC_STATE_PATH, JSON.stringify(syncState, null, 2));
console.log(IS_DRY_RUN ? '=== DRY RUN COMPLETE ===' : '=== SYNC COMPLETE ===');