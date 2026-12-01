#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const OUT = path.resolve('./fnl-build');

function writeFiles(rootDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(OUT, rootDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf-8');
  }
}

// ============================================================================
// SHARED CORE CPT & HEALTH MODULE (Embedded in Module 1 & Drop-in for Module 2)
// ============================================================================
const FNL_CORE_PHP = `<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! function_exists( 'fnl_get_lineup_post_type' ) ) {
	function fnl_get_lineup_post_type() {
		return apply_filters( 'fnl_lineup_post_type', defined( 'FNL_LINEUP_CPT' ) ? FNL_LINEUP_CPT : 'performer' );
	}
}

add_action( 'init', function() {
	if ( ! post_type_exists( 'package' ) ) {
		register_post_type( 'package', array(
			'labels'       => array( 'name' => 'Packages', 'singular_name' => 'Package' ),
			'public'       => true,
			'show_in_rest' => true,
			'menu_icon'    => 'dashicons-tickets-alt',
			'supports'     => array( 'title', 'editor', 'thumbnail', 'excerpt', 'custom-fields', 'page-attributes' ),
			'rewrite'      => array( 'slug' => 'packages', 'with_front' => false ),
		) );
	}

	if ( ! taxonomy_exists( 'package_category' ) ) {
		register_taxonomy( 'package_category', 'package', array(
			'labels'       => array( 'name' => 'Package Categories', 'singular_name' => 'Package Category' ),
			'public'       => true,
			'hierarchical' => true,
			'show_in_rest' => true,
		) );
	}

	if ( 'performer' === fnl_get_lineup_post_type() ) {
		if ( ! post_type_exists( 'performer' ) ) {
			register_post_type( 'performer', array(
				'labels'       => array( 'name' => 'Performers', 'singular_name' => 'Performer' ),
				'public'       => true,
				'show_in_rest' => true,
				'menu_icon'    => 'dashicons-microphone',
				'supports'     => array( 'title', 'editor', 'thumbnail', 'excerpt', 'custom-fields' ),
				'rewrite'      => array( 'slug' => 'performers', 'with_front' => false ),
			) );
		}
		if ( ! taxonomy_exists( 'performer_category' ) ) {
			register_taxonomy( 'performer_category', 'performer', array(
				'labels'       => array( 'name' => 'Performer Categories', 'singular_name' => 'Performer Category' ),
				'public'       => true,
				'hierarchical' => true,
				'show_in_rest' => true,
			) );
		}
	}

	if ( ! post_type_exists( 'faq' ) ) {
		register_post_type( 'faq', array(
			'labels'       => array( 'name' => 'FAQs', 'singular_name' => 'FAQ' ),
			'public'       => true,
			'show_in_rest' => true,
			'menu_icon'    => 'dashicons-editor-help',
			'supports'     => array( 'title', 'editor', 'custom-fields', 'page-attributes' ),
		) );
	}

	if ( ! taxonomy_exists( 'faq_category' ) ) {
		register_taxonomy( 'faq_category', 'faq', array(
			'labels'       => array( 'name' => 'FAQ Categories', 'singular_name' => 'FAQ Category' ),
			'public'       => true,
			'hierarchical' => true,
			'show_in_rest' => true,
		) );
	}
} );

add_action( 'rest_api_init', function() {
	register_rest_route( 'fnl/v1', '/health', array(
		'methods'             => 'GET',
		'permission_callback' => '__return_true',
		'callback'            => function() {
			$pt = fnl_get_lineup_post_type();
			$td = get_stylesheet_directory();
			return rest_ensure_response( array(
				'status'       => 'ok',
				'site_url'     => home_url( '/' ),
				'active_theme' => wp_get_theme()->get( 'Name' ),
				'lineup_cpt'   => $pt,
				'counts'       => array(
					'pages'          => (int) ( wp_count_posts( 'page' )->publish ?? 0 ),
					'packages'       => (int) ( wp_count_posts( 'package' )->publish ?? 0 ),
					'performers'     => (int) ( wp_count_posts( $pt )->publish ?? 0 ),
					'faqs'           => (int) ( wp_count_posts( 'faq' )->publish ?? 0 ),
					'faq_categories' => (int) wp_count_terms( array( 'taxonomy' => 'faq_category', 'hide_empty' => false ) ),
					'attachments'    => (int) ( wp_count_posts( 'attachment' )->inherit ?? 0 ),
				),
				'assets'       => array(
					'styles_css'    => file_exists( $td . '/assets/css/styles.css' ),
					'festival_js'   => file_exists( $td . '/assets/js/festival.js' ),
					'compare_js'    => file_exists( $td . '/assets/js/compare.js' ),
					'countdown_js'  => file_exists( $td . '/assets/js/countdown.js' ),
					'marquee_js'    => file_exists( $td . '/assets/js/marquee.js' ),
					'header_part'   => file_exists( $td . '/template-parts/dist-header.php' ),
					'footer_part'   => file_exists( $td . '/template-parts/dist-footer.php' ),
					'modals_part'   => file_exists( $td . '/assets/dist-modals.php' ),
				),
			) );
		},
	) );
} );
`;

// ============================================================================
// SHARED CONTENT MIGRATOR SCRIPT (Used by both Module 1 and Module 2)
// ============================================================================
const MIGRATE_CONTENT_JS = `import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as cheerio from 'cheerio';
import mime from 'mime-types';
import 'dotenv/config';

const cfg = JSON.parse(fs.readFileSync(path.resolve('migration.config.json'), 'utf-8'));
const SRC = path.resolve(process.env.SOURCE_DIST_DIR || './dist');
const WP = (process.env.WP_SITE_URL || '').replace(/\\/$/, '');
const AUTH = 'Basic ' + Buffer.from(process.env.WP_USERNAME + ':' + (process.env.WP_APP_PASSWORD || '').replace(/\\s+/g, '')).toString('base64');

async function wpFetch(ep, opt = {}, ns = '/wp-json/wp/v2') {
  const r = await fetch(WP + ns + ep, { ...opt, headers: { Authorization: AUTH, ...(opt.headers || {}) } });
  const t = await r.text();
  const d = (() => { try { return JSON.parse(t); } catch { return t; } })();
  if (!r.ok) throw new Error('WP ' + r.status + ' ' + ep + ': ' + t);
  return d;
}

async function ensureTerm(tax, name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const ex = await wpFetch(tax + '?slug=' + encodeURIComponent(slug));
  if (Array.isArray(ex) && ex.length) return ex[0].id;
  return (await wpFetch(tax, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, slug }) })).id;
}

async function upsert(ep, slug, payload) {
  const ex = await wpFetch(ep + '?slug=' + encodeURIComponent(slug) + '&status=any');
  const body = JSON.stringify({ ...payload, slug, status: 'publish' });
  return wpFetch(Array.isArray(ex) && ex.length ? ep + '/' + ex[0].id : ep, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
}

function rewriteHtmlUrls(html, mediaMap) {
  let out = html;
  const entries = [...mediaMap.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [oldPath, media] of entries) {
    out = out.split(oldPath).join(media.url);
  }
  for (const dir of cfg.packageDirs) {
    out = out.replace(
      new RegExp(\`href=(['"])\\\\/\${dir}\\\\/?(#[^'"]*)?(['"])\`, 'g'),
      \`href=$1\${WP}/packages/\${dir}/$2$3\`
    );
  }
  out = out.replace(/href=(['"])\\/(lineup|experience|faqs)\\/?(#[^'"]*)?(['"])/g, \`href=$1\${WP}/$2/$3$4\`);
  out = out.replace(/href=(['"])\\/(#[^'"]*)?(['"])/g, \`href=$1\${WP}/$2$3\`);
  return out;
}

function htmlFileToSectionBlocks(filePath, mediaMap) {
  if (!fs.existsSync(filePath)) return '';
  const $ = cheerio.load(fs.readFileSync(filePath, 'utf-8'));
  const $main = $('main').first();
  const container = $main.length ? $main : $('body');
  const blocks = [];

  container.children('section, div, article').each((_, el) => {
    const raw = rewriteHtmlUrls($.html(el), mediaMap);
    blocks.push(\`<!-- wp:html -->\\n\${raw}\\n<!-- /wp:html -->\`);
  });

  return blocks.join('\\n\\n');
}

// 1. Upload all dist/assets images with MD5 deduplication
const manifestPath = path.resolve('.media-manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) : {};
const mediaMap = new Map();

async function walk(d) {
  if (!fs.existsSync(d)) return [];
  const o = [];
  for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) o.push(...(await walk(f)));
    else o.push(f);
  }
  return o;
}

for (const fp of await walk(path.join(SRC, 'assets'))) {
  if (!/\\.(webp|jpg|jpeg|png|gif|avif)$/i.test(fp)) continue;
  const rel = '/' + path.relative(SRC, fp).split(path.sep).join('/');
  const buf = await fs.promises.readFile(fp);
  const hash = crypto.createHash('md5').update(buf).digest('hex');
  if (manifest[hash]) { mediaMap.set(rel, manifest[hash]); continue; }
  try {
    const up = await wpFetch('/media', {
      method: 'POST',
      headers: {
        'Content-Disposition': \`attachment; filename="\${path.basename(fp)}"\`,
        'Content-Type': mime.lookup(fp) || 'application/octet-stream',
      },
      body: buf,
    });
    manifest[hash] = { id: up.id, url: up.source_url };
    mediaMap.set(rel, manifest[hash]);
    console.log('[Media]', rel);
  } catch (e) {
    console.warn('[Skip]', path.basename(fp), e.message);
  }
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

// 2. Migrate 4 Main Pages (Each <section> = separate wp:html block)
const pages = [
  { slug: 'packages', title: 'Packages', file: 'index.html' },
  { slug: 'lineup', title: 'Lineup', file: 'lineup/index.html' },
  { slug: 'experience', title: 'Experience', file: 'experience/index.html' },
  { slug: 'faqs', title: 'FAQs', file: 'faqs/index.html' },
];
for (const p of pages) {
  const content = htmlFileToSectionBlocks(path.join(SRC, p.file), mediaMap);
  await upsert('/pages', p.slug, { title: p.title, content });
  console.log('[Page]', p.title);
}

// 3. Migrate All 6 Package Detail Pages into Package CPT (+ package_category)
for (let i = 0; i < cfg.packageDirs.length; i++) {
  const dir = cfg.packageDirs[i];
  const filePath = path.join(SRC, dir, 'index.html');
  if (!fs.existsSync(filePath)) continue;
  const $ = cheerio.load(fs.readFileSync(filePath, 'utf-8'));
  const title = $('main h1').first().text().trim() || dir;
  const firstImg = $('main img[src*="/assets/"]').first().attr('src');
  const featuredId = firstImg && mediaMap.has(firstImg) ? mediaMap.get(firstImg).id : 0;
  const catName = (dir === 'desert-oracle' || dir === 'paradise-club') ? 'Group Packages' : 'Weekend Packages';
  const catId = await ensureTerm('/package_category', catName);
  const content = htmlFileToSectionBlocks(filePath, mediaMap);

  await upsert('/package', dir, {
    title,
    content,
    featured_media: featuredId,
    package_category: [catId],
    menu_order: i + 1,
  });
  console.log('[Package CPT]', title, '-> /packages/' + dir + '/');
}

// 4. Populate Performer CPT (54 Performers across 5 Stages — ready for later use / tm_attractions)
const linPath = path.join(SRC, 'lineup/index.html');
if (fs.existsSync(linPath)) {
  const $ = cheerio.load(fs.readFileSync(linPath, 'utf-8'));
  for (const sec of $('main section.performer-stage').toArray()) {
    const $s = $(sec), stageName = $s.find('h2').first().text().trim() || 'Featured';
    const catId = await ensureTerm(cfg.lineupTaxEndpoint, stageName);
    for (const card of $s.find('article, li, .roster-card').toArray()) {
      const $c = $(card), src = $c.find('img').first().attr('src') || '';
      if (!src.includes('/performers/')) continue;
      const name = $c.find('h3,h4,.name').first().text().trim();
      if (!name) continue;
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const m = mediaMap.get(src);
      const payload = { title: name, content: $c.find('p').first().text().trim(), featured_media: m ? m.id : 0 };
      if (cfg.lineupTaxEndpoint === '/performer_category') payload.performer_category = [catId];
      await upsert(cfg.lineupCptEndpoint, slug, payload);
    }
  }
  console.log('[Performer CPT] Synced.');
}

// 5. Populate FAQ CPT (47 FAQs across 9 Categories — ready for later use)
const faqPath = path.join(SRC, 'faqs/index.html');
if (fs.existsSync(faqPath)) {
  const $ = cheerio.load(fs.readFileSync(faqPath, 'utf-8'));
  for (const h2 of $('main h2[id]').toArray()) {
    const $h2 = $(h2), catName = $h2.text().trim();
    const dets = $h2.closest('section').find('details').toArray();
    if (!dets.length) continue;
    const catId = await ensureTerm('/faq_category', catName);
    for (let i = 0; i < dets.length; i++) {
      const $d = $(dets[i]), q = $d.find('summary').first().text().trim();
      const a = $d.clone().children('summary').remove().end().html()?.trim() || '';
      if (!q) continue;
      await upsert('/faq', q.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60), {
        title: q,
        content: a,
        menu_order: i + 1,
        faq_category: [catId],
      });
    }
  }
  console.log('[FAQ CPT] Synced.');
}

console.log('=== MIGRATION COMPLETE ===');
`;

const CHECK_HEALTH_JS = `import 'dotenv/config';
const WP = (process.env.WP_SITE_URL || '').replace(/\\/$/, '');
const r = await fetch(WP + '/wp-json/fnl/v1/health');
console.log(JSON.stringify(await r.json(), null, 2));
`;

const MIGRATION_CONFIG_JSON = `{
  "lineupCptEndpoint": "/performer",
  "lineupTaxEndpoint": "/performer_category",
  "cssFiles": ["styles.css", "festival.css", "poster.css", "countdown.css", "desert-oracle.css", "roster.css"],
  "jsFiles": ["festival.js", "compare.js", "countdown.js", "marquee.js", "roster.js"],
  "packageDirs": ["desert-oracle", "paradise-club", "players-club", "cactus-club", "diamond-deck", "diamond-rail"]
}
`;

// ============================================================================
// MODULE 1: FRESH SETUP (fear-and-laughing theme + bundled fnl-core + migrator)
// ============================================================================
writeFiles('module-1-fresh-setup/fear-and-laughing', {
  'style.css': `/*
Theme Name: Fear & Laughing
Author: Fear & Laughing Team
Description: Custom WordPress theme for Fear & Laughing.
Version: 1.0.0
Requires at least: 6.5
Tested up to: 6.8
Requires PHP: 8.1
Text Domain: fear-and-laughing
*/
`,

  'inc/fnl-core/fnl-core.php': FNL_CORE_PHP,

  'functions.php': `<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'FNL_THEME_VERSION', '1.0.0' );
define( 'FNL_THEME_DIR', get_template_directory() );
define( 'FNL_THEME_URI', get_template_directory_uri() );

require_once FNL_THEME_DIR . '/inc/fnl-core/fnl-core.php';

add_action( 'after_setup_theme', function() {
	add_theme_support( 'title-tag' );
	add_theme_support( 'post-thumbnails' );
	add_theme_support( 'custom-logo', array(
		'height'      => 120,
		'width'       => 360,
		'flex-height' => true,
		'flex-width'  => true,
	) );
	add_theme_support( 'html5', array( 'search-form', 'gallery', 'caption', 'style', 'script' ) );
	register_nav_menus( array(
		'primary' => 'Primary Header Menu',
		'footer'  => 'Footer Menu',
	) );
} );

add_action( 'widgets_init', function() {
	register_sidebar( array(
		'name'          => 'Footer Social & Info',
		'id'            => 'fnl-footer-widgets',
		'description'   => 'Add social links or extra info to the footer.',
		'before_widget' => '<div id="%1$s" class="fnl-footer-widget %2$s">',
		'after_widget'  => '</div>',
		'before_title'  => '<h3 class="fnl-widget-title">',
		'after_title'   => '</h3>',
	) );
} );

function fnl_ver( $rel ) {
	$full = FNL_THEME_DIR . $rel;
	return file_exists( $full ) ? (string) filemtime( $full ) : FNL_THEME_VERSION;
}

add_action( 'wp_enqueue_scripts', function() {
	$styles = array(
		'fnl-styles'        => '/assets/css/styles.css',
		'fnl-festival'      => '/assets/css/festival.css',
		'fnl-poster'        => '/assets/css/poster.css',
		'fnl-countdown'     => '/assets/css/countdown.css',
		'fnl-desert-oracle' => '/assets/css/desert-oracle.css',
		'fnl-roster'        => '/assets/css/roster.css',
	);
	foreach ( $styles as $handle => $rel ) {
		if ( file_exists( FNL_THEME_DIR . $rel ) && filesize( FNL_THEME_DIR . $rel ) > 0 ) {
			wp_enqueue_style( $handle, FNL_THEME_URI . $rel, array(), fnl_ver( $rel ) );
		}
	}

	// Minimal alignment helpers for dynamic WP menus & footer widgets
	wp_register_style( 'fnl-wp-helpers', false );
	wp_enqueue_style( 'fnl-wp-helpers' );
	wp_add_inline_style( 'fnl-wp-helpers', '
		.fnl-wp-menu { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 1.25rem; align-items: center; }
		.fnl-wp-menu li { margin: 0; }
		.custom-logo-link img { max-height: 54px; width: auto; display: block; }
		.fnl-footer-widgets { margin-top: 1.25rem; display: flex; flex-wrap: wrap; gap: 1.25rem; align-items: center; }
	' );

	$scripts = array(
		'fnl-marquee-js'   => '/assets/js/marquee.js',
		'fnl-festival-js'  => '/assets/js/festival.js',
		'fnl-compare-js'   => '/assets/js/compare.js',
		'fnl-countdown-js' => '/assets/js/countdown.js',
		'fnl-roster-js'    => '/assets/js/roster.js',
	);
	foreach ( $scripts as $handle => $rel ) {
		if ( file_exists( FNL_THEME_DIR . $rel ) && filesize( FNL_THEME_DIR . $rel ) > 0 ) {
			wp_enqueue_script( $handle, FNL_THEME_URI . $rel, array(), fnl_ver( $rel ), true );
		}
	}

	wp_localize_script( 'fnl-festival-js', 'fnlThemeData', array(
		'siteUrl'   => home_url( '/' ),
		'themeUrl'  => FNL_THEME_URI . '/',
		'assetsUrl' => FNL_THEME_URI . '/assets/media/',
	) );
} );

add_filter( 'script_loader_tag', function( $tag, $handle ) {
	if ( 'fnl-marquee-js' === $handle ) {
		return str_replace( ' src', ' type="module" src', $tag );
	}
	return $tag;
}, 10, 2 );

add_action( 'init', function() {
	remove_action( 'wp_head', 'print_emoji_detection_script', 7 );
	remove_action( 'wp_print_styles', 'print_emoji_styles' );
	remove_action( 'wp_head', 'wp_generator' );
} );
`,

  'header.php': `<?php ?><!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="preload" href="<?php echo esc_url( FNL_THEME_URI . '/assets/media/serif-display.woff' ); ?>" as="font" type="font/woff" crossorigin>
	<?php wp_head(); ?>
</head>
<body id="top" <?php body_class(); ?>>
<?php wp_body_open(); ?>
<?php
$dist_header = FNL_THEME_DIR . '/template-parts/dist-header.php';
if ( file_exists( $dist_header ) ) {
	include $dist_header;
}
?>
`,

  'footer.php': `<?php
$dist_footer = FNL_THEME_DIR . '/template-parts/dist-footer.php';
if ( file_exists( $dist_footer ) ) {
	include $dist_footer;
}
wp_footer();
?>
</body>
</html>
`,

  'front-page.php': `<?php get_header(); ?>
<main id="main">
	<?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?>
</main>
<?php get_footer();
`,

  'page.php': `<?php get_header(); ?>
<main id="main">
	<?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?>
</main>
<?php get_footer();
`,

  'single-package.php': `<?php get_header(); ?>
<main id="main">
	<?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?>
</main>
<?php get_footer();
`,

  'index.php': `<?php get_header(); ?>
<main id="main">
	<?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?>
</main>
<?php get_footer();
`,

  '404.php': `<?php get_header(); ?>
<main id="main" style="padding:4rem 1.5rem;text-align:center;">
	<h1>Page Not Found</h1>
	<p><a href="<?php echo esc_url( home_url( '/' ) ); ?>">Return Home</a></p>
</main>
<?php get_footer();
`,

  'template-parts/.gitkeep': '',
  'assets/css/.gitkeep': '',
  'assets/js/.gitkeep': '',
  'assets/media/.gitkeep': '',
});

writeFiles('module-1-fresh-setup/migrator', {
  'package.json': `{
  "name": "fnl-fresh-migrator",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "sync-assets": "node 1-sync-assets.js",
    "migrate-content": "node 2-migrate-content.js",
    "migrate": "npm run sync-assets && npm run migrate-content",
    "health": "node 3-check-health.js"
  },
  "dependencies": {
    "cheerio": "^1.0.0",
    "dotenv": "^16.4.5",
    "mime-types": "^2.1.35"
  }
}
`,

  '.env.example': `SOURCE_DIST_DIR=/Users/yourname/path/to/dist
THEME_DIR=/Users/yourname/Local Sites/your-site/app/public/wp-content/themes/fear-and-laughing
WP_SITE_URL=http://your-site.local
WP_USERNAME=your-wp-admin-username
WP_APP_PASSWORD=xxxx xxxx xxxx xxxx xxxx xxxx
`,

  'migration.config.json': MIGRATION_CONFIG_JSON,

  '1-sync-assets.js': `import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import 'dotenv/config';

const cfg = JSON.parse(fs.readFileSync(path.resolve('migration.config.json'), 'utf-8'));
const SRC = path.resolve(process.env.SOURCE_DIST_DIR || './dist');
const THEME = path.resolve(process.env.THEME_DIR || '../fear-and-laughing');

async function copyDir(s, d) {
  if (!fs.existsSync(s)) return 0;
  await fs.promises.mkdir(d, { recursive: true });
  let n = 0;
  for (const e of await fs.promises.readdir(s, { withFileTypes: true })) {
    const sp = path.join(s, e.name), dp = path.join(d, e.name);
    if (e.isDirectory()) n += await copyDir(sp, dp);
    else { await fs.promises.copyFile(sp, dp); n++; }
  }
  return n;
}

await fs.promises.mkdir(path.join(THEME, 'assets/css'), { recursive: true });
for (const f of cfg.cssFiles) {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) continue;
  const css = (await fs.promises.readFile(p, 'utf-8')).replace(/url\\((['"]?)(?:\\/)?assets\\//g, 'url($1../media/');
  await fs.promises.writeFile(path.join(THEME, 'assets/css', f), css, 'utf-8');
  console.log('[CSS]', f);
}

await fs.promises.mkdir(path.join(THEME, 'assets/js'), { recursive: true });
for (const f of cfg.jsFiles) {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) continue;
  const js = (await fs.promises.readFile(p, 'utf-8')).replace(/(['"\`])\\/assets\\//g, '(window.fnlThemeData ? window.fnlThemeData.assetsUrl : "/assets/") + $1');
  await fs.promises.writeFile(path.join(THEME, 'assets/js', f), js, 'utf-8');
  console.log('[JS] ', f);
}

const count = await copyDir(path.join(SRC, 'assets'), path.join(THEME, 'assets/media'));
console.log('[Media/Fonts] Synced', count, 'files.');

// Extract dist header, footer, and modals with Option 1 dynamic WP hooks (Logo, Menus, Footer Widgets)
const idxPath = path.join(SRC, 'index.html');
if (fs.existsSync(idxPath)) {
  const $ = cheerio.load(fs.readFileSync(idxPath, 'utf-8'));
  const partsDir = path.join(THEME, 'template-parts');
  await fs.promises.mkdir(partsDir, { recursive: true });

  const rewritePart = (html) => {
    let out = html
      .replace(/(src|href|srcset)=(['"])\\/assets\\//g, '$1=$2<?php echo esc_url( FNL_THEME_URI . "/assets/media/" ); ?>')
      .replace(/href=(['"])\\/(lineup|experience|faqs)\\/?(#[^'"]*)?(['"])/g, 'href=$1<?php echo esc_url( home_url( "/$2/$3" ) ); ?>$4')
      .replace(/href=(['"])\\/(#[^'"]*)?(['"])/g, 'href=$1<?php echo esc_url( home_url( "/$2" ) ); ?>$3');
    for (const dir of cfg.packageDirs) {
      out = out.replace(
        new RegExp(\`href=(['"])\\\\/\${dir}\\\\/?(#[^'"]*)?(['"])\`, 'g'),
        \`href=$1<?php echo esc_url( home_url( "/packages/\${dir}/$2" ) ); ?>$3\`
      );
    }
    return out;
  };

  // Dynamic Header: Customizer Logo + Primary Menu with dist fallbacks (placeholder swap avoids Cheerio PHP mangling)
  const $hdr = $('body > header').first().clone();
  if ($hdr.length) {
    let logoPhp = '';
    const $logoLink = $hdr.find('a.brand, a.site-logo, a[href="/"], a[href="#top"]').first();
    if ($logoLink.length) {
      const fallbackLogo = rewritePart($.html($logoLink));
      logoPhp = \`<?php if ( has_custom_logo() ) : the_custom_logo(); else : ?>\${fallbackLogo}<?php endif; ?>\`;
      $logoLink.replaceWith('__FNL_LOGO_SLOT__');
    }
    let navPhp = '';
    const $nav = $hdr.find('nav').first();
    if ($nav.length) {
      const fallbackNav = rewritePart($nav.html());
      navPhp = \`<?php if ( has_nav_menu( 'primary' ) ) : wp_nav_menu( array( 'theme_location' => 'primary', 'container' => false, 'menu_class' => 'fnl-wp-menu' ) ); else : ?>\${fallbackNav}<?php endif; ?>\`;
      $nav.html('__FNL_PRIMARY_NAV_SLOT__');
    }
    let finalHdr = rewritePart($.html($hdr));
    if (logoPhp) finalHdr = finalHdr.replace('__FNL_LOGO_SLOT__', logoPhp);
    if (navPhp) finalHdr = finalHdr.replace('__FNL_PRIMARY_NAV_SLOT__', navPhp);
    await fs.promises.writeFile(path.join(partsDir, 'dist-header.php'), finalHdr, 'utf-8');
  }

  // Dynamic Footer: Footer Menu + Footer Social/Info Widget Area + Modals
  const $ftr = $('body > footer').first().clone();
  const dialogsHtml = $('body > dialog').toArray().map((d) => $.html(d)).join('\\n');
  if ($ftr.length) {
    let fNavPhp = '';
    const $fNav = $ftr.find('nav').first();
    if ($fNav.length) {
      const fallbackFNav = rewritePart($fNav.html());
      fNavPhp = \`<?php if ( has_nav_menu( 'footer' ) ) : wp_nav_menu( array( 'theme_location' => 'footer', 'container' => false, 'menu_class' => 'fnl-wp-menu' ) ); else : ?>\${fallbackFNav}<?php endif; ?>\`;
      $fNav.html('__FNL_FOOTER_NAV_SLOT__');
    }
    $ftr.append('__FNL_FOOTER_WIDGETS_SLOT__');
    let finalFtr = rewritePart($.html($ftr) + '\\n' + dialogsHtml);
    if (fNavPhp) finalFtr = finalFtr.replace('__FNL_FOOTER_NAV_SLOT__', fNavPhp);
    finalFtr = finalFtr.replace(
      '__FNL_FOOTER_WIDGETS_SLOT__',
      \`<?php if ( is_active_sidebar( 'fnl-footer-widgets' ) ) : ?><div class="fnl-footer-widgets wrap"><?php dynamic_sidebar( 'fnl-footer-widgets' ); ?></div><?php endif; ?>\`
    );
    await fs.promises.writeFile(path.join(partsDir, 'dist-footer.php'), finalFtr, 'utf-8');
  }
  console.log('[Theme Parts] Extracted dynamic dist-header.php and dist-footer.php (with modals).');
}
`,

  '2-migrate-content.js': MIGRATE_CONTENT_JS,
  '3-check-health.js': CHECK_HEALTH_JS,
});

// ============================================================================
// MODULE 2: SUKI-CHILD SETUP (External Drop-In + Independent Content Migrator)
// ============================================================================
writeFiles('module-2-suki-child/suki-child-dropin', {
  'inc/fnl-core/fnl-core.php': FNL_CORE_PHP,

  'fnl-custom-functions.php': `<?php
/**
 * Drop-in integration for suki-child (CPTs + dist CSS/JS + pop-up modals).
 * Leaves suki-child style.css, header.php, and footer.php untouched.
 *
 * Add this single line to suki-child/functions.php:
 *   require_once get_stylesheet_directory() . '/fnl-custom-functions.php';
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'FNL_CHILD_DIR', get_stylesheet_directory() );
define( 'FNL_CHILD_URI', get_stylesheet_directory_uri() );

require_once FNL_CHILD_DIR . '/inc/fnl-core/fnl-core.php';

function fnl_child_ver( $rel ) {
	$full = FNL_CHILD_DIR . $rel;
	return file_exists( $full ) ? (string) filemtime( $full ) : '1.0.0';
}

add_action( 'wp_enqueue_scripts', function() {
	$styles = array(
		'fnl-styles'        => '/assets/css/styles.css',
		'fnl-festival'      => '/assets/css/festival.css',
		'fnl-poster'        => '/assets/css/poster.css',
		'fnl-countdown'     => '/assets/css/countdown.css',
		'fnl-desert-oracle' => '/assets/css/desert-oracle.css',
		'fnl-roster'        => '/assets/css/roster.css',
	);
	foreach ( $styles as $handle => $rel ) {
		if ( file_exists( FNL_CHILD_DIR . $rel ) && filesize( FNL_CHILD_DIR . $rel ) > 0 ) {
			wp_enqueue_style( $handle, FNL_CHILD_URI . $rel, array(), fnl_child_ver( $rel ) );
		}
	}

	$scripts = array(
		'fnl-marquee-js'   => '/assets/js/marquee.js',
		'fnl-festival-js'  => '/assets/js/festival.js',
		'fnl-compare-js'   => '/assets/js/compare.js',
		'fnl-countdown-js' => '/assets/js/countdown.js',
		'fnl-roster-js'    => '/assets/js/roster.js',
	);
	foreach ( $scripts as $handle => $rel ) {
		if ( file_exists( FNL_CHILD_DIR . $rel ) && filesize( FNL_CHILD_DIR . $rel ) > 0 ) {
			wp_enqueue_script( $handle, FNL_CHILD_URI . $rel, array(), fnl_child_ver( $rel ), true );
		}
	}

	wp_localize_script( 'fnl-festival-js', 'fnlThemeData', array(
		'siteUrl'   => home_url( '/' ),
		'themeUrl'  => FNL_CHILD_URI . '/',
		'assetsUrl' => FNL_CHILD_URI . '/assets/media/',
	) );
}, 20 );

add_filter( 'script_loader_tag', function( $tag, $handle ) {
	if ( 'fnl-marquee-js' === $handle ) {
		return str_replace( ' src', ' type="module" src', $tag );
	}
	return $tag;
}, 10, 2 );

add_action( 'wp_footer', function() {
	$modals = FNL_CHILD_DIR . '/assets/dist-modals.php';
	if ( file_exists( $modals ) ) {
		include $modals;
	}
}, 20 );
`,

  'README.txt': `SUKI-CHILD DROP-IN INSTRUCTIONS
===============================
1. Copy 'fnl-custom-functions.php' and the 'inc/' folder into your active suki-child theme directory:
   wp-content/themes/suki-child/

2. Add this single line to the bottom of wp-content/themes/suki-child/functions.php:
   require_once get_stylesheet_directory() . '/fnl-custom-functions.php';

3. Visit Settings -> Permalinks and click Save Changes (flushes CPT rewrite rules).

4. Configure module-2-suki-child/migrator/.env (pointing THEME_DIR to suki-child) and run:
   npm install
   npm run migrate
   npm run health
`,
});

writeFiles('module-2-suki-child/migrator', {
  'package.json': `{
  "name": "fnl-suki-child-migrator",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "sync-assets": "node 1-sync-assets.js",
    "migrate-content": "node 2-migrate-content.js",
    "migrate": "npm run sync-assets && npm run migrate-content",
    "health": "node 3-check-health.js"
  },
  "dependencies": {
    "cheerio": "^1.0.0",
    "dotenv": "^16.4.5",
    "mime-types": "^2.1.35"
  }
}
`,

  '.env.example': `SOURCE_DIST_DIR=/Users/yourname/path/to/dist
THEME_DIR=/Users/yourname/Local Sites/your-suki-site/app/public/wp-content/themes/suki-child
WP_SITE_URL=http://your-suki-site.local
WP_USERNAME=your-wp-admin-username
WP_APP_PASSWORD=xxxx xxxx xxxx xxxx xxxx xxxx
`,

  'migration.config.json': MIGRATION_CONFIG_JSON,

  '1-sync-assets.js': `import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import 'dotenv/config';

const cfg = JSON.parse(fs.readFileSync(path.resolve('migration.config.json'), 'utf-8'));
const SRC = path.resolve(process.env.SOURCE_DIST_DIR || './dist');
const THEME = path.resolve(process.env.THEME_DIR || '../suki-child');

async function copyDir(s, d) {
  if (!fs.existsSync(s)) return 0;
  await fs.promises.mkdir(d, { recursive: true });
  let n = 0;
  for (const e of await fs.promises.readdir(s, { withFileTypes: true })) {
    const sp = path.join(s, e.name), dp = path.join(d, e.name);
    if (e.isDirectory()) n += await copyDir(sp, dp);
    else { await fs.promises.copyFile(sp, dp); n++; }
  }
  return n;
}

// 1. Copy CSS into suki-child/assets/css/ (leaving suki-child/style.css untouched)
await fs.promises.mkdir(path.join(THEME, 'assets/css'), { recursive: true });
for (const f of cfg.cssFiles) {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) continue;
  const css = (await fs.promises.readFile(p, 'utf-8')).replace(/url\\((['"]?)(?:\\/)?assets\\//g, 'url($1../media/');
  await fs.promises.writeFile(path.join(THEME, 'assets/css', f), css, 'utf-8');
  console.log('[CSS]', f);
}

// 2. Copy JS into suki-child/assets/js/
await fs.promises.mkdir(path.join(THEME, 'assets/js'), { recursive: true });
for (const f of cfg.jsFiles) {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) continue;
  const js = (await fs.promises.readFile(p, 'utf-8')).replace(/(['"\`])\\/assets\\//g, '(window.fnlThemeData ? window.fnlThemeData.assetsUrl : "/assets/") + $1');
  await fs.promises.writeFile(path.join(THEME, 'assets/js', f), js, 'utf-8');
  console.log('[JS] ', f);
}

// 3. Copy media & fonts into suki-child/assets/media/
const count = await copyDir(path.join(SRC, 'assets'), path.join(THEME, 'assets/media'));
console.log('[Media/Fonts] Synced', count, 'files.');

// 4. Extract ONLY <dialog> modals (skips dist header & footer completely)
const idxPath = path.join(SRC, 'index.html');
if (fs.existsSync(idxPath)) {
  const $ = cheerio.load(fs.readFileSync(idxPath, 'utf-8'));
  const dialogsHtml = $('body > dialog')
    .toArray()
    .map((d) => $.html(d))
    .join('\\n')
    .replace(/(src|href|srcset)=(['"])\\/assets\\//g, '$1=$2<?php echo esc_url( FNL_CHILD_URI . "/assets/media/" ); ?>');
  await fs.promises.writeFile(path.join(THEME, 'assets/dist-modals.php'), dialogsHtml, 'utf-8');
  console.log('[Modals] Extracted assets/dist-modals.php (header/footer untouched).');
}
`,

  '2-migrate-content.js': MIGRATE_CONTENT_JS,
  '3-check-health.js': CHECK_HEALTH_JS,
});

console.log('Build complete in:', OUT);
console.log('  1. fnl-build/module-1-fresh-setup/  (fear-and-laughing theme + migrator)');
console.log('  2. fnl-build/module-2-suki-child/   (suki-child-dropin + independent migrator)');
