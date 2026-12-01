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
// SHARED CORE: CPTs, CSS Asset Vars API, Chrome Bootstrap & Health Endpoint
// ============================================================================
const FNL_CORE_PHP = `<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }

if ( ! function_exists( 'fnl_get_lineup_post_type' ) ) {
	function fnl_get_lineup_post_type() {
		return apply_filters( 'fnl_lineup_post_type', defined( 'FNL_LINEUP_CPT' ) ? FNL_LINEUP_CPT : 'performer' );
	}
}

if ( ! function_exists( 'fnl_build_css_asset_vars_inline' ) ) {
	function fnl_build_css_asset_vars_inline() {
		$vars = get_option( 'fnl_css_asset_vars', array() );
		if ( ! is_array( $vars ) || empty( $vars ) ) { return ''; }
		$lines = array();
		foreach ( $vars as $key => $val ) {
			if ( preg_match( '/^--fnl-img-[a-z0-9-]+$/', (string) $key ) && is_string( $val ) && '' !== $val ) {
				$safe = str_starts_with( $val, '/' ) ? preg_replace( '/[^a-zA-Z0-9\\/_.-]/', '', $val ) : esc_url_raw( $val );
				if ( '' !== $safe ) { $lines[] = $key . ': url("' . $safe . '");'; }
			}
		}
		return empty( $lines ) ? '' : ':root { ' . implode( ' ', $lines ) . ' }';
	}
}

add_action( 'init', function() {
	if ( ! post_type_exists( 'package' ) ) {
		register_post_type( 'package', array(
			'labels' => array( 'name' => 'Packages', 'singular_name' => 'Package' ),
			'public' => true, 'show_in_rest' => true, 'menu_icon' => 'dashicons-tickets-alt',
			'supports' => array( 'title', 'editor', 'thumbnail', 'excerpt', 'custom-fields', 'page-attributes' ),
			'rewrite' => array( 'slug' => 'packages', 'with_front' => false ),
		) );
	}
	if ( ! taxonomy_exists( 'package_category' ) ) {
		register_taxonomy( 'package_category', 'package', array(
			'labels' => array( 'name' => 'Package Categories', 'singular_name' => 'Package Category' ),
			'public' => true, 'hierarchical' => true, 'show_in_rest' => true,
		) );
	}
	if ( 'performer' === fnl_get_lineup_post_type() ) {
		if ( ! post_type_exists( 'performer' ) ) {
			register_post_type( 'performer', array(
				'labels' => array( 'name' => 'Performers', 'singular_name' => 'Performer' ),
				'public' => true, 'show_in_rest' => true, 'menu_icon' => 'dashicons-microphone',
				'supports' => array( 'title', 'editor', 'thumbnail', 'excerpt', 'custom-fields' ),
				'rewrite' => array( 'slug' => 'performers', 'with_front' => false ),
			) );
		}
		if ( ! taxonomy_exists( 'performer_category' ) ) {
			register_taxonomy( 'performer_category', 'performer', array(
				'labels' => array( 'name' => 'Performer Categories', 'singular_name' => 'Performer Category' ),
				'public' => true, 'hierarchical' => true, 'show_in_rest' => true,
			) );
		}
	}
	if ( ! post_type_exists( 'faq' ) ) {
		register_post_type( 'faq', array(
			'labels' => array( 'name' => 'FAQs', 'singular_name' => 'FAQ' ),
			'public' => false, 'show_ui' => true, 'show_in_rest' => true,
			'exclude_from_search' => true, 'publicly_queryable' => false,
			'menu_icon' => 'dashicons-editor-help',
			'supports' => array( 'title', 'editor', 'custom-fields', 'page-attributes' ),
		) );
	}
	if ( ! taxonomy_exists( 'faq_category' ) ) {
		register_taxonomy( 'faq_category', 'faq', array(
			'labels' => array( 'name' => 'FAQ Categories', 'singular_name' => 'FAQ Category' ),
			'public' => false, 'show_ui' => true, 'hierarchical' => true, 'show_in_rest' => true,
		) );
	}
} );

if ( ! function_exists( 'fnl_upsert_nav_menu' ) ) {
	function fnl_upsert_nav_menu( $menu_name, $items, $force = false ) {
		$existing = wp_get_nav_menu_object( $menu_name );
		if ( $existing ) {
			$menu_id = (int) $existing->term_id;
			if ( ! $force ) { return $menu_id; }
			foreach ( (array) wp_get_nav_menu_items( $menu_id ) as $old ) {
				if ( isset( $old->ID ) ) { wp_delete_post( $old->ID, true ); }
			}
		} else {
			$menu_id = wp_create_nav_menu( $menu_name );
			if ( is_wp_error( $menu_id ) ) { return 0; }
		}
		foreach ( (array) $items as $item ) {
			$title = sanitize_text_field( $item['title'] ?? '' );
			$url   = trim( (string) ( $item['url'] ?? '#' ) );
			if ( '' === $title ) { continue; }
			wp_update_nav_menu_item( $menu_id, 0, array(
				'menu-item-title' => $title, 'menu-item-url' => $url,
				'menu-item-status' => 'publish', 'menu-item-type' => 'custom',
			) );
		}
		return (int) $menu_id;
	}
}

add_action( 'rest_api_init', function() {
	register_rest_route( 'fnl/v1', '/health', array(
		'methods' => 'GET', 'permission_callback' => '__return_true',
		'callback' => function() {
			$pt = fnl_get_lineup_post_type();
			$td = get_stylesheet_directory();
			$cv = get_option( 'fnl_css_asset_vars', array() );
			return rest_ensure_response( array(
				'status' => 'ok', 'version' => '2.0.0', 'site_url' => home_url( '/' ),
				'active_theme' => wp_get_theme()->get( 'Name' ), 'lineup_cpt' => $pt,
				'chrome_bootstrapped' => (bool) get_option( 'fnl_chrome_bootstrapped', false ),
				'css_vars_count' => is_array( $cv ) ? count( $cv ) : 0,
				'counts' => array(
					'pages' => (int) ( wp_count_posts( 'page' )->publish ?? 0 ),
					'packages' => (int) ( wp_count_posts( 'package' )->publish ?? 0 ),
					'performers' => (int) ( wp_count_posts( $pt )->publish ?? 0 ),
					'faqs' => (int) ( wp_count_posts( 'faq' )->publish ?? 0 ),
					'faq_categories' => (int) wp_count_terms( array( 'taxonomy' => 'faq_category', 'hide_empty' => false ) ),
					'attachments' => (int) ( wp_count_posts( 'attachment' )->inherit ?? 0 ),
				),
				'assets' => array(
					'styles_css' => file_exists( $td . '/assets/css/styles.css' ),
					'festival_js' => file_exists( $td . '/assets/js/festival.js' ),
					'compare_js' => file_exists( $td . '/assets/js/compare.js' ),
					'countdown_js' => file_exists( $td . '/assets/js/countdown.js' ),
					'marquee_js' => file_exists( $td . '/assets/js/marquee.js' ),
					'roster_js' => file_exists( $td . '/assets/js/roster.js' ),
					'modals_packages' => file_exists( $td . '/template-parts/dist-modals-packages.php' ) || file_exists( $td . '/assets/dist-modals-packages.php' ),
					'modals_experience' => file_exists( $td . '/template-parts/dist-modals-experience.php' ) || file_exists( $td . '/assets/dist-modals-experience.php' ),
				),
			) );
		},
	) );

	register_rest_route( 'fnl/v1', '/css-assets', array(
		'methods' => 'POST',
		'permission_callback' => function() { return current_user_can( 'manage_options' ); },
		'callback' => function( WP_REST_Request $req ) {
			$incoming = $req->get_param( 'vars' );
			if ( ! is_array( $incoming ) ) { return new WP_Error( 'invalid_vars', 'Expected vars object.', array( 'status' => 400 ) ); }
			$existing = get_option( 'fnl_css_asset_vars', array() );
			if ( ! is_array( $existing ) ) { $existing = array(); }
			foreach ( $incoming as $k => $v ) {
				if ( preg_match( '/^--fnl-img-[a-z0-9-]+$/', (string) $k ) && is_string( $v ) && '' !== $v ) {
					$clean = str_starts_with( $v, '/' ) ? preg_replace( '/[^a-zA-Z0-9\\/_.-]/', '', $v ) : esc_url_raw( $v );
					if ( '' !== $clean ) { $existing[ $k ] = $clean; }
				}
			}
			update_option( 'fnl_css_asset_vars', $existing, true );
			return rest_ensure_response( array( 'status' => 'updated', 'count' => count( $existing ) ) );
		},
	) );

	register_rest_route( 'fnl/v1', '/bootstrap-chrome', array(
		'methods' => 'POST',
		'permission_callback' => function() { return current_user_can( 'manage_options' ); },
		'callback' => function( WP_REST_Request $req ) {
			$force = (bool) $req->get_param( 'force' );
			flush_rewrite_rules( false );
			if ( get_option( 'fnl_chrome_bootstrapped', false ) && ! $force ) {
				return rest_ensure_response( array( 'status' => 'preserved', 'message' => 'Header/footer menus and widgets preserved.' ) );
			}
			$logo_id = absint( $req->get_param( 'logo_id' ) );
			if ( $logo_id > 0 ) { set_theme_mod( 'custom_logo', $logo_id ); }
			$front_id = absint( $req->get_param( 'front_page_id' ) );
			if ( $front_id > 0 ) { update_option( 'show_on_front', 'page' ); update_option( 'page_on_front', $front_id ); }

			$menus = is_array( $req->get_param( 'menus' ) ) ? $req->get_param( 'menus' ) : array();
			$primary_id  = fnl_upsert_nav_menu( 'Primary Menu', $menus['primary'] ?? array(), $force );
			$explore_id  = fnl_upsert_nav_menu( 'Explore', $menus['explore'] ?? array(), $force );
			$social_id   = fnl_upsert_nav_menu( 'Social', $menus['social'] ?? array(), $force );
			$policies_id = fnl_upsert_nav_menu( 'Policies & Help', $menus['policies'] ?? array(), $force );

			if ( $primary_id > 0 ) {
				$locs = get_theme_mod( 'nav_menu_locations', array() );
				if ( ! is_array( $locs ) ) { $locs = array(); }
				$locs['primary'] = $primary_id;
				set_theme_mod( 'nav_menu_locations', $locs );
			}

			$html_w = get_option( 'widget_custom_html', array( '_multiwidget' => 1 ) );
			$nav_w  = get_option( 'widget_nav_menu', array( '_multiwidget' => 1 ) );
			if ( ! is_array( $html_w ) ) { $html_w = array( '_multiwidget' => 1 ); }
			if ( ! is_array( $nav_w ) ) { $nav_w = array( '_multiwidget' => 1 ); }

			$html_w[101] = array( 'title' => '', 'content' => wp_kses_post( (string) ( $req->get_param( 'footer_brand_html' ) ?? '' ) ) );
			$html_w[102] = array( 'title' => '', 'content' => wp_kses_post( (string) ( $req->get_param( 'footer_legal_html' ) ?? '' ) ) );
			$nav_w[201]  = array( 'title' => 'Explore', 'nav_menu' => $explore_id );
			$nav_w[202]  = array( 'title' => 'Social', 'nav_menu' => $social_id );
			$nav_w[203]  = array( 'title' => 'Policies & Help', 'nav_menu' => $policies_id );
			update_option( 'widget_custom_html', $html_w );
			update_option( 'widget_nav_menu', $nav_w );

			$sb = get_option( 'sidebars_widgets', array() );
			if ( ! is_array( $sb ) ) { $sb = array(); }
			$sb['fnl-footer-1']      = array( 'custom_html-101' );
			$sb['fnl-footer-2']      = array( 'nav_menu-201' );
			$sb['fnl-footer-3']      = array( 'nav_menu-202' );
			$sb['fnl-footer-4']      = array( 'nav_menu-203' );
			$sb['fnl-footer-bottom'] = array( 'custom_html-102' );
			update_option( 'sidebars_widgets', $sb );
			update_option( 'fnl_chrome_bootstrapped', 1 );

			return rest_ensure_response( array(
				'status' => 'bootstrapped',
				'menus'  => array( 'primary' => $primary_id, 'explore' => $explore_id, 'social' => $social_id, 'policies' => $policies_id ),
			) );
		},
	) );
} );
`;

// ============================================================================
// SHARED MIGRATOR LIBRARY: lib/dist-source.js (.zip or Folder + CSS Vars)
// ============================================================================
const DIST_SOURCE_JS = `import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';

export function cssVarNameForAsset(relPath) {
  return '--fnl-img-' + relPath.replace(/^\\/?assets\\//i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function resolveSourceDist() {
  const zipEnv = (process.env.SOURCE_DIST_ZIP || '').trim();
  const dirEnv = (process.env.SOURCE_DIST_DIR || '').trim();
  if (zipEnv) {
    const zipPath = path.resolve(zipEnv);
    if (!fs.existsSync(zipPath)) throw new Error('SOURCE_DIST_ZIP not found: ' + zipPath);
    const tmpDir = path.resolve('./.tmp-dist');
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    new AdmZip(zipPath).extractAllTo(tmpDir, true);
    const nested = path.join(tmpDir, 'dist');
    const resolved = fs.existsSync(path.join(nested, 'index.html')) ? nested : tmpDir;
    if (!fs.existsSync(path.join(resolved, 'index.html'))) throw new Error('Extracted ZIP missing index.html: ' + zipPath);
    console.log('[Source] Extracted ZIP ->', resolved);
    return resolved;
  }
  if (!dirEnv) throw new Error('Set SOURCE_DIST_ZIP or SOURCE_DIST_DIR in .env');
  const dirPath = path.resolve(dirEnv);
  if (!fs.existsSync(path.join(dirPath, 'index.html'))) throw new Error('SOURCE_DIST_DIR missing index.html: ' + dirPath);
  return dirPath;
}
`;

// ============================================================================
// SHARED MIGRATOR SCRIPT: 2-migrate-content.js
// ============================================================================
const MIGRATE_CONTENT_JS = `import fs from 'fs';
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
const WP = (process.env.WP_SITE_URL || '').replace(/\\/$/, '');
if (!WP) throw new Error('WP_SITE_URL is required in .env');

const SITE_HOST = new URL(WP).hostname.replace(/[^a-z0-9.-]/gi, '_');
const MANIFEST_PATH = path.resolve('.media-manifest.' + SITE_HOST + '.json');
const SYNC_STATE_PATH = path.resolve('.sync-state.' + SITE_HOST + '.json');
const AUTH = 'Basic ' + Buffer.from((process.env.WP_USERNAME || '') + ':' + (process.env.WP_APP_PASSWORD || '').replace(/\\s+/g, '')).toString('base64');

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
    out = out.replace(new RegExp('href=([\\x27"])\\\\/' + dir + '\\\\/?(#[^\\x27"]*)?([\\x27"])', 'g'), 'href=$1/packages/' + dir + '/$2$3');
  }
  out = out.replace(/href=(['"])\\/(lineup|experience|faqs)\\/?(#[^'"]*)?(['"])/g, 'href=$1/$2/$3$4');
  out = out.replace(/href=(['"])\\/(#[^'"]*)?(['"])/g, 'href=$1/$2$3');
  return out;
}

const titleCase = (s) => (s || '').replace(/[-_]+/g, ' ').replace(/\\b\\w/g, (c) => c.toUpperCase()).trim();

function makeUniqueName(raw, used) {
  const base = (raw || 'Content Section').replace(/\\s+/g, ' ').trim().slice(0, 48) || 'Content Section';
  if (!used.has(base)) { used.add(base); return base; }
  let i = 2; while (used.has(base + ' ' + i)) i++;
  const n = base + ' ' + i; used.add(n); return n;
}

function deriveBlockName($, $el, used, fallback) {
  const cand = $el.find('h1,h2,h3').first().text().trim() || $el.attr('aria-label') || titleCase($el.attr('id')) || titleCase(($el.attr('class') || '').trim().split(/\\s+/)[0]) || fallback;
  return makeUniqueName(cand, used);
}

function buildHtmlBlock(name, html) {
  const serialized = '<!-- wp:html ' + JSON.stringify({ metadata: { name } }) + ' -->\\n' + html.trim() + '\\n<!-- /wp:html -->';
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
  return '<!-- wp:group ' + JSON.stringify(attrs) + ' -->\\n<' + tag + idAttr + clsAttr + '>\\n' + inner + '\\n</' + tag + '>\\n<!-- /wp:group -->';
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
      return t === 'section' || t === 'article' || /\\b(oracle-story|oracle-venue-pair|faq-groups|performer-stage)\\b/.test($(c).attr('class') || '') || $(c).attr('id') === 'lineup-roster';
    });
    return major.length >= 2 || kids.some((c) => $(c).attr('id') === 'lineup-roster' || $(c).hasClass('faq-groups'));
  }
  return false;
}

const isMajor = ($, el) => {
  const t = (el.tagName || '').toLowerCase();
  return t === 'section' || t === 'article' || t === 'nav' || /\\b(oracle-story|oracle-venue-pair|faq-groups|performer-stage)\\b/.test($(el).attr('class') || '') || $(el).attr('id') === 'lineup-roster';
};

function splitContainer($, $container, mediaMap, used, leafBlocks) {
  const pieces = [];
  let minor = [];
  const flush = () => {
    if (!minor.length) return;
    const label = deriveBlockName($, $(minor[0]), used, 'Section Intro');
    const blk = buildHtmlBlock(label, minor.map((n) => rewriteHtmlUrls($.html(n), mediaMap)).join('\\n'));
    leafBlocks.push(blk); pieces.push(blk.serialized); minor = [];
  };
  for (const child of $container.children().toArray()) {
    const $c = $(child);
    if (isStructuralWrapper($, $c)) {
      flush();
      const tag = (child.tagName || 'div').toLowerCase();
      const id = ($c.attr('id') || '').trim(), cls = ($c.attr('class') || '').trim();
      const gName = makeUniqueName(titleCase(id) || titleCase(cls.split(/\\s+/).find((x) => x !== 'wrap') || 'Section Group'), used);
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
  return pieces.join('\\n\\n');
}

function parsePageIntoBlocks(filePath, mediaMap) {
  if (!fs.existsSync(filePath)) return { fullContent: '', leafBlocks: [] };
  const $ = cheerio.load(fs.readFileSync(filePath, 'utf-8'));
  const $root = $('main').first().length ? $('main').first() : $('body');
  const leafBlocks = [];
  const fullContent = splitContainer($, $root, mediaMap, new Set(), leafBlocks);
  return { fullContent, leafBlocks };
}

function patchLiveBlocks(liveRaw, changedBlocks) {
  let updated = liveRaw;
  const patchedNames = [], missingNames = [];
  for (const blk of changedBlocks) {
    const esc = JSON.stringify({ metadata: { name: blk.name } }).replace(/[.*+?^{}()$|[\\]\\\\]/g, '\\\\$&');
    const re = new RegExp('<!-- wp:html ' + esc + ' -->[\\\\s\\\\S]*?<!-- \\\\/wp:html -->');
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
  if (!/\\.(webp|jpg|jpeg|png|gif|avif|svg)$/i.test(fp)) continue;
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
    manifest[hash] = { id: up.id, path: relPath };
    mediaMap.set(rel, manifest[hash]);
    cssImageVars[cssVarNameForAsset(rel)] = relPath;
    uploadedCount++;
    console.log('[Media Uploaded]', rel, '->', relPath);
  } catch (e) { console.warn('[Media Skip]', path.basename(fp), e.message); }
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
`;

const CHECK_HEALTH_JS = `import 'dotenv/config';
const WP = (process.env.WP_SITE_URL || '').replace(/\\/$/, '');
const r = await fetch(WP + '/wp-json/fnl/v1/health');
console.log(JSON.stringify(await r.json(), null, 2));
`;

function makeSyncAssetsJs(isSukiChild) {
  const modalOutDir = isSukiChild ? 'assets' : 'template-parts';
  const defaultTheme = isSukiChild ? '../suki-child' : '../fear-and-laughing';
  return `import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import 'dotenv/config';
import { resolveSourceDist, cssVarNameForAsset } from './lib/dist-source.js';

const cfg = JSON.parse(fs.readFileSync(path.resolve('migration.config.json'), 'utf-8'));
const SRC = resolveSourceDist();
const THEME = path.resolve(process.env.THEME_DIR || '${defaultTheme}');

// 1. Copy ONLY webfonts (.woff/.woff2) -> assets/fonts/ (ZERO images in theme)
const fontsDir = path.join(THEME, 'assets/fonts');
await fs.promises.mkdir(fontsDir, { recursive: true });
let fontCount = 0;
async function copyFonts(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await copyFonts(full);
    else if (/\\.(woff2?|ttf|otf)$/i.test(e.name)) { await fs.promises.copyFile(full, path.join(fontsDir, e.name)); fontCount++; }
  }
}
await copyFonts(path.join(SRC, 'assets'));
console.log('[Fonts] Synced', fontCount, 'font files (0 images copied to theme).');

// 2. Copy & rewrite CSS (fonts -> ../fonts/, images -> CSS vars var(--fnl-img-*))
const cssDir = path.join(THEME, 'assets/css');
await fs.promises.mkdir(cssDir, { recursive: true });
for (const f of cfg.cssFiles) {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) continue;
  const rewritten = (await fs.promises.readFile(p, 'utf-8')).replace(
    /url\\(\\s*(['"]?)(?:\\.?\\/)?assets\\/([^'")]+)\\1\\s*\\)/g,
    (_, _q, rel) => /\\.(woff2?|ttf|otf|eot)$/i.test(rel) ? "url('../fonts/" + path.basename(rel) + "')" : 'var(' + cssVarNameForAsset(rel) + ')'
  );
  await fs.promises.writeFile(path.join(cssDir, f), rewritten, 'utf-8');
  console.log('[CSS]', f);
}

// 3. Copy JS -> assets/js/
const jsDir = path.join(THEME, 'assets/js');
await fs.promises.mkdir(jsDir, { recursive: true });
for (const f of cfg.jsFiles) {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) continue;
  await fs.promises.copyFile(p, path.join(jsDir, f));
  console.log('[JS] ', f);
}

// 4. Extract route-specific <dialog> modals (transparent GIF placeholder prevents 404 on load)
const modalDir = path.join(THEME, '${modalOutDir}');
await fs.promises.mkdir(modalDir, { recursive: true });
const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
for (const [htmlFile, outFile] of [['index.html', 'dist-modals-packages.php'], ['experience/index.html', 'dist-modals-experience.php']]) {
  const full = path.join(SRC, htmlFile);
  if (!fs.existsSync(full)) continue;
  const $ = cheerio.load(fs.readFileSync(full, 'utf-8'));
  const dialogs = $('body > dialog').toArray().map((d) => {
    const $d = $(d).clone();
    $d.find('img[src*="/assets/"]').attr('src', BLANK_GIF);
    return $.html($d);
  }).join('\\n');
  if (dialogs) { fs.writeFileSync(path.join(modalDir, outFile), dialogs + '\\n', 'utf-8'); console.log('[Modals]', outFile); }
}
`;
}

// ============================================================================
// MODULE 1: FRESH SETUP (fear-and-laughing theme + bundled fnl-core + migrator)
// ============================================================================
writeFiles('module-1-fresh-setup/fear-and-laughing', {
  'style.css': `/*
Theme Name: Fear & Laughing
Author: Fear & Laughing Team
Description: Custom WordPress theme for Fear & Laughing.
Version: 2.0.0
Requires at least: 6.5
Tested up to: 6.8
Requires PHP: 8.1
Text Domain: fear-and-laughing
*/
`,
  'inc/fnl-core/fnl-core.php': FNL_CORE_PHP,
  'assets/css/fnl-chrome.css': `.skip-link.sr-only { position: absolute; left: -9999px; top: 0; z-index: 10000; background: #c6a862; color: #0d0b14; padding: .75rem 1.25rem; font-weight: 700; text-decoration: none; }
.skip-link.sr-only:focus { left: 1rem; top: 1rem; }
a:focus-visible, button:focus-visible, summary:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #c6a862; outline-offset: 2px; }
#main .wp-block-group, #main .wp-block-group > * { margin-block-start: 0; }

.fnl-site-header { position: sticky; top: 0; z-index: 900; background: rgba(16,19,27,.95); backdrop-filter: blur(10px); border-bottom: 1px solid #333541; }
.fnl-header-inner { display: flex; align-items: center; justify-content: space-between; gap: 1.5rem; min-height: 76px; padding-block: .65rem; }
.fnl-brand-slot { flex: 0 0 auto; display: flex; align-items: center; }
.fnl-brand-slot .custom-logo-link, .fnl-brand-slot .fnl-brand-fallback { display: inline-flex; align-items: center; text-decoration: none; color: #f6f1e7; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
.fnl-brand-slot .custom-logo { max-height: 48px; width: auto; display: block; }

.fnl-nav-toggle { display: none; align-items: center; justify-content: center; width: 44px; height: 44px; padding: 0; background: transparent; border: 1px solid rgba(246,241,231,.3); border-radius: 6px; color: #f6f1e7; cursor: pointer; }
.fnl-nav-toggle-bars, .fnl-nav-toggle-bars::before, .fnl-nav-toggle-bars::after { display: block; width: 20px; height: 2px; background: currentColor; position: relative; transition: transform .2s ease, opacity .2s ease; }
.fnl-nav-toggle-bars::before, .fnl-nav-toggle-bars::after { content: ""; position: absolute; left: 0; }
.fnl-nav-toggle-bars::before { top: -6px; }
.fnl-nav-toggle-bars::after { top: 6px; }
.fnl-nav-toggle[aria-expanded="true"] .fnl-nav-toggle-bars { background: transparent; }
.fnl-nav-toggle[aria-expanded="true"] .fnl-nav-toggle-bars::before { top: 0; transform: rotate(45deg); }
.fnl-nav-toggle[aria-expanded="true"] .fnl-nav-toggle-bars::after { top: 0; transform: rotate(-45deg); }

.fnl-primary-nav .fnl-wp-menu { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: nowrap; align-items: center; gap: clamp(1rem, 2.5vw, 2.25rem); }
.fnl-primary-nav .fnl-wp-menu li { margin: 0; white-space: nowrap; }
.fnl-primary-nav .fnl-wp-menu a { color: #ddd4c7; text-decoration: none; font-size: .9rem; font-weight: 700; letter-spacing: .03em; padding: .45rem 0; }
.fnl-primary-nav .fnl-wp-menu a:hover, .fnl-primary-nav .fnl-wp-menu .current-menu-item > a { color: #c6a862; }

@media (max-width: 768px) {
  .fnl-nav-toggle { display: inline-flex; }
  .fnl-primary-nav { display: none; position: absolute; top: 100%; left: 0; right: 0; background: #10131b; border-bottom: 1px solid rgba(198,168,98,.25); padding: .75rem 1.5rem 1.25rem; box-shadow: 0 14px 32px rgba(0,0,0,.55); }
  .fnl-primary-nav.is-open { display: block; }
  .fnl-primary-nav .fnl-wp-menu { flex-direction: column; align-items: stretch; gap: .15rem; }
  .fnl-primary-nav .fnl-wp-menu a { display: flex; align-items: center; min-height: 44px; padding: .5rem .25rem; border-bottom: 1px solid rgba(255,255,255,.08); }
}

.fnl-site-footer { background: #0e111a; border-top: 1px solid #45424d; color: #d6cfc3; padding-top: 2.25rem; }
.fnl-footer-grid { display: grid; grid-template-columns: 1.6fr 1fr 1fr 1fr; gap: 2rem; padding-block: 1.5rem 2.25rem; }
.fnl-footer-col .fnl-widget-title { font-size: .82rem; text-transform: uppercase; letter-spacing: .12em; color: #c6a862; margin: 0 0 .75rem; }
.fnl-footer-col ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .45rem; }
.fnl-footer-col a { color: #e9e0cf; text-decoration: none; font-size: .92rem; }
.fnl-footer-col a:hover { color: #c6a862; text-decoration: underline; }
.fnl-footer-logo, .fnl-footer-venue { display: block; height: auto; max-width: 100%; }
.fnl-footer-dates { font-size: .88rem; color: #b7afa2; margin-top: .75rem; }
.fnl-footer-bottom { border-top: 1px solid #3d3d49; padding-block: 1rem 1.25rem; font-size: .86rem; color: #bdb8af; }
.fnl-footer-bottom p { margin: 0; }
@media (max-width: 960px) { .fnl-footer-grid { grid-template-columns: 1fr 1fr; } }
@media (max-width: 600px) { .fnl-footer-grid { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; } }
`,
  'assets/js/fnl-nav.js': `(function(){var b=document.querySelector('.fnl-nav-toggle'),n=document.getElementById('fnl-primary-nav');if(!b||!n)return;function set(o){b.setAttribute('aria-expanded',o?'true':'false');n.classList.toggle('is-open',o);}b.addEventListener('click',function(){set(b.getAttribute('aria-expanded')!=='true');});document.addEventListener('keydown',function(e){if(e.key==='Escape'&&n.classList.contains('is-open')){set(false);b.focus();}});n.querySelectorAll('a').forEach(function(a){a.addEventListener('click',function(){if(window.innerWidth<=768)set(false);});});window.addEventListener('resize',function(){if(window.innerWidth>768&&n.classList.contains('is-open'))set(false);});})();
`,
  'functions.php': `<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }

define( 'FNL_THEME_VERSION', '2.0.0' );
define( 'FNL_THEME_DIR', get_template_directory() );
define( 'FNL_THEME_URI', get_template_directory_uri() );

require_once FNL_THEME_DIR . '/inc/fnl-core/fnl-core.php';

add_action( 'after_setup_theme', function() {
	add_theme_support( 'title-tag' );
	add_theme_support( 'post-thumbnails' );
	add_theme_support( 'custom-logo', array( 'height' => 120, 'width' => 360, 'flex-height' => true, 'flex-width' => true ) );
	add_theme_support( 'html5', array( 'search-form', 'gallery', 'caption', 'style', 'script' ) );
	register_nav_menus( array( 'primary' => 'Primary Header Menu' ) );
} );

add_action( 'widgets_init', function() {
	$areas = array(
		'fnl-footer-1'      => array( 'Footer 1 — Brand & Logo', 'Logo, venue mark, and event dates.' ),
		'fnl-footer-2'      => array( 'Footer 2 — Explore', 'Assign the Explore navigation menu.' ),
		'fnl-footer-3'      => array( 'Footer 3 — Social', 'Assign the Social navigation menu.' ),
		'fnl-footer-4'      => array( 'Footer 4 — Policies & Help', 'Assign the Policies & Help menu.' ),
		'fnl-footer-bottom' => array( 'Footer Bottom — Copyright', 'Bottom bar legal and copyright text.' ),
	);
	foreach ( $areas as $id => $meta ) {
		register_sidebar( array(
			'name' => $meta[0], 'id' => $id, 'description' => $meta[1],
			'before_widget' => '<div id="%1$s" class="fnl-footer-widget %2$s">', 'after_widget' => '</div>',
			'before_title' => '<h2 class="fnl-widget-title">', 'after_title' => '</h2>',
		) );
	}
} );

function fnl_enqueue_if_exists( $type, $handle, $rel, $deps = array() ) {
	$full = FNL_THEME_DIR . $rel;
	if ( ! file_exists( $full ) || 0 === filesize( $full ) ) { return; }
	$ver = (string) filemtime( $full );
	if ( 'style' === $type ) { wp_enqueue_style( $handle, FNL_THEME_URI . $rel, $deps, $ver ); }
	else { wp_enqueue_script( $handle, FNL_THEME_URI . $rel, $deps, $ver, true ); }
}

add_action( 'wp_enqueue_scripts', function() {
	$is_home = is_front_page() || is_page( 'packages' );
	$is_pkg  = is_singular( 'package' );
	$is_lin  = is_page( 'lineup' );
	$is_exp  = is_page( 'experience' );
	$is_faq  = is_page( 'faqs' );

	fnl_enqueue_if_exists( 'style', 'fnl-styles', '/assets/css/styles.css', array( 'wp-block-library' ) );
	fnl_enqueue_if_exists( 'style', 'fnl-festival', '/assets/css/festival.css', array( 'fnl-styles' ) );
	fnl_enqueue_if_exists( 'style', 'fnl-poster', '/assets/css/poster.css', array( 'fnl-festival' ) );
	if ( $is_home ) { fnl_enqueue_if_exists( 'style', 'fnl-countdown', '/assets/css/countdown.css', array( 'fnl-festival' ) ); }
	if ( $is_pkg )  { fnl_enqueue_if_exists( 'style', 'fnl-desert-oracle', '/assets/css/desert-oracle.css', array( 'fnl-festival' ) ); }
	if ( $is_lin )  { fnl_enqueue_if_exists( 'style', 'fnl-roster', '/assets/css/roster.css', array( 'fnl-festival' ) ); }
	fnl_enqueue_if_exists( 'style', 'fnl-chrome', '/assets/css/fnl-chrome.css', array( 'fnl-poster' ) );

	$vars = fnl_build_css_asset_vars_inline();
	if ( '' !== $vars ) { wp_add_inline_style( 'fnl-styles', $vars ); }

	fnl_enqueue_if_exists( 'script', 'fnl-nav-js', '/assets/js/fnl-nav.js' );
	fnl_enqueue_if_exists( 'script', 'fnl-marquee-js', '/assets/js/marquee.js' );
	if ( $is_home || $is_pkg || $is_exp || $is_faq ) { fnl_enqueue_if_exists( 'script', 'fnl-festival-js', '/assets/js/festival.js' ); }
	if ( $is_home ) {
		fnl_enqueue_if_exists( 'script', 'fnl-compare-js', '/assets/js/compare.js' );
		fnl_enqueue_if_exists( 'script', 'fnl-countdown-js', '/assets/js/countdown.js' );
	}
	if ( $is_lin ) { fnl_enqueue_if_exists( 'script', 'fnl-roster-js', '/assets/js/roster.js' ); }
}, 20 );

add_filter( 'script_loader_tag', function( $tag, $handle ) {
	return 'fnl-marquee-js' === $handle ? str_replace( ' src', ' type="module" src', $tag ) : $tag;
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
	<link rel="preload" href="<?php echo esc_url( FNL_THEME_URI . '/assets/fonts/serif-display.woff' ); ?>" as="font" type="font/woff" crossorigin>
	<?php wp_head(); ?>
</head>
<body id="top" <?php body_class(); ?>>
<?php wp_body_open(); ?>
<a class="skip-link sr-only" href="#main">Skip to main content</a>
<header class="fnl-site-header" role="banner">
	<div class="wrap fnl-header-inner">
		<div class="fnl-brand-slot">
			<?php if ( has_custom_logo() ) : the_custom_logo(); else : ?>
				<a class="fnl-brand-fallback" href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php bloginfo( 'name' ); ?></a>
			<?php endif; ?>
		</div>
		<button type="button" class="fnl-nav-toggle" aria-expanded="false" aria-controls="fnl-primary-nav" aria-label="Toggle navigation menu">
			<span class="fnl-nav-toggle-bars" aria-hidden="true"></span>
		</button>
		<nav id="fnl-primary-nav" class="fnl-primary-nav" aria-label="Primary navigation">
			<?php
			if ( has_nav_menu( 'primary' ) ) {
				wp_nav_menu( array( 'theme_location' => 'primary', 'container' => false, 'menu_class' => 'fnl-wp-menu', 'depth' => 1 ) );
			} else {
				echo '<ul class="fnl-wp-menu"><li><a href="' . esc_url( home_url( '/' ) ) . '">Packages</a></li><li><a href="' . esc_url( home_url( '/lineup/' ) ) . '">Lineup</a></li><li><a href="' . esc_url( home_url( '/experience/' ) ) . '">Experience</a></li><li><a href="' . esc_url( home_url( '/faqs/' ) ) . '">FAQs</a></li></ul>';
			}
			?>
		</nav>
	</div>
</header>
`,
  'footer.php': `<?php ?>
<footer class="fnl-site-footer" role="contentinfo">
	<div class="festival-signoff"><p class="island-title festival-signoff-title">Reality Ends at Check-In.</p></div>
	<div class="wrap fnl-footer-grid">
		<div class="fnl-footer-col fnl-footer-col-1"><?php if ( is_active_sidebar( 'fnl-footer-1' ) ) { dynamic_sidebar( 'fnl-footer-1' ); } else { echo '<p><strong>' . esc_html( get_bloginfo( 'name' ) ) . '</strong></p>'; } ?></div>
		<div class="fnl-footer-col fnl-footer-col-2"><?php if ( is_active_sidebar( 'fnl-footer-2' ) ) { dynamic_sidebar( 'fnl-footer-2' ); } ?></div>
		<div class="fnl-footer-col fnl-footer-col-3"><?php if ( is_active_sidebar( 'fnl-footer-3' ) ) { dynamic_sidebar( 'fnl-footer-3' ); } ?></div>
		<div class="fnl-footer-col fnl-footer-col-4"><?php if ( is_active_sidebar( 'fnl-footer-4' ) ) { dynamic_sidebar( 'fnl-footer-4' ); } ?></div>
	</div>
	<div class="fnl-footer-bottom"><div class="wrap"><?php if ( is_active_sidebar( 'fnl-footer-bottom' ) ) { dynamic_sidebar( 'fnl-footer-bottom' ); } else { echo '<p>&copy; ' . esc_html( gmdate( 'Y' ) ) . ' ' . esc_html( get_bloginfo( 'name' ) ) . '</p>'; } ?></div></div>
</footer>
<?php
if ( is_front_page() || is_page( 'packages' ) || is_singular( 'package' ) ) {
	$m = FNL_THEME_DIR . '/template-parts/dist-modals-packages.php';
	if ( file_exists( $m ) ) { include $m; }
} elseif ( is_page( 'experience' ) ) {
	$m = FNL_THEME_DIR . '/template-parts/dist-modals-experience.php';
	if ( file_exists( $m ) ) { include $m; }
}
wp_footer();
?>
</body>
</html>
`,
  'front-page.php': `<?php get_header(); ?><main id="main" tabindex="-1"><?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?></main><?php get_footer();`,
  'page.php': `<?php get_header(); ?><main id="main" tabindex="-1"><?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?></main><?php get_footer();`,
  'single-package.php': `<?php get_header(); ?><main id="main" tabindex="-1"><?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?></main><?php get_footer();`,
  'index.php': `<?php get_header(); ?><main id="main" tabindex="-1"><?php while ( have_posts() ) : the_post(); the_content(); endwhile; ?></main><?php get_footer();`,
  '404.php': `<?php get_header(); ?><main id="main" tabindex="-1" style="padding:4rem 1.5rem;text-align:center;"><h1>Page Not Found</h1><p><a href="<?php echo esc_url( home_url( '/' ) ); ?>">Return Home</a></p></main><?php get_footer();`,
  'template-parts/.gitkeep': '',
  'assets/fonts/.gitkeep': '',
});

writeFiles('module-1-fresh-setup/migrator', {
  'package.json': `{"name":"fnl-fresh-migrator","version":"2.0.0","type":"module","scripts":{"sync-assets":"node 1-sync-assets.js","migrate-content":"node 2-migrate-content.js","migrate":"npm run sync-assets && npm run migrate-content","update-dist":"node 2-migrate-content.js --update","update-dist:dry":"node 2-migrate-content.js --update --dry-run","health":"node 3-check-health.js"},"dependencies":{"adm-zip":"^0.5.16","cheerio":"^1.0.0","dotenv":"^16.4.5","mime-types":"^2.1.35"}}
`,
  '.env.example': `SOURCE_DIST_ZIP=/Users/yourname/Downloads/new-dist.zip
# SOURCE_DIST_DIR=/Users/yourname/path/to/dist
THEME_DIR=/Users/yourname/path/to/fnl-build/module-1-fresh-setup/fear-and-laughing
WP_SITE_URL=http://your-site.local
WP_USERNAME=your-wp-admin-username
WP_APP_PASSWORD=xxxx xxxx xxxx xxxx xxxx xxxx
`,
  'migration.config.json': `{"skipChromeBootstrap":false,"lineupCptEndpoint":"/performer","lineupTaxEndpoint":"/performer_category","cssFiles":["styles.css","festival.css","poster.css","countdown.css","desert-oracle.css","roster.css"],"jsFiles":["festival.js","compare.js","countdown.js","marquee.js","roster.js"],"packageDirs":["desert-oracle","paradise-club","players-club","cactus-club","diamond-deck","diamond-rail"]}
`,
  'lib/dist-source.js': DIST_SOURCE_JS,
  '1-sync-assets.js': makeSyncAssetsJs(false),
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
 * Drop-in integration for suki-child (CPTs + route-scoped dist CSS/JS + CSS image vars + modals).
 * Add this single line to suki-child/functions.php:
 *   require_once get_stylesheet_directory() . '/fnl-custom-functions.php';
 */
if ( ! defined( 'ABSPATH' ) ) { exit; }

define( 'FNL_CHILD_DIR', get_stylesheet_directory() );
define( 'FNL_CHILD_URI', get_stylesheet_directory_uri() );

require_once FNL_CHILD_DIR . '/inc/fnl-core/fnl-core.php';

function fnl_child_enqueue( $type, $handle, $rel, $deps = array() ) {
	$full = FNL_CHILD_DIR . $rel;
	if ( ! file_exists( $full ) || 0 === filesize( $full ) ) { return; }
	$ver = (string) filemtime( $full );
	if ( 'style' === $type ) { wp_enqueue_style( $handle, FNL_CHILD_URI . $rel, $deps, $ver ); }
	else { wp_enqueue_script( $handle, FNL_CHILD_URI . $rel, $deps, $ver, true ); }
}

add_action( 'wp_enqueue_scripts', function() {
	$is_home = is_front_page() || is_page( 'packages' );
	$is_pkg  = is_singular( 'package' );
	$is_lin  = is_page( 'lineup' );
	$is_exp  = is_page( 'experience' );
	$is_faq  = is_page( 'faqs' );

	fnl_child_enqueue( 'style', 'fnl-styles', '/assets/css/styles.css', array( 'wp-block-library' ) );
	fnl_child_enqueue( 'style', 'fnl-festival', '/assets/css/festival.css', array( 'fnl-styles' ) );
	fnl_child_enqueue( 'style', 'fnl-poster', '/assets/css/poster.css', array( 'fnl-festival' ) );
	if ( $is_home ) { fnl_child_enqueue( 'style', 'fnl-countdown', '/assets/css/countdown.css', array( 'fnl-festival' ) ); }
	if ( $is_pkg )  { fnl_child_enqueue( 'style', 'fnl-desert-oracle', '/assets/css/desert-oracle.css', array( 'fnl-festival' ) ); }
	if ( $is_lin )  { fnl_child_enqueue( 'style', 'fnl-roster', '/assets/css/roster.css', array( 'fnl-festival' ) ); }

	$inline = fnl_build_css_asset_vars_inline() . ' #main .wp-block-group, #main .wp-block-group > *, .entry-content .wp-block-group, .entry-content .wp-block-group > * { margin-block-start: 0; }';
	wp_add_inline_style( 'fnl-styles', $inline );

	fnl_child_enqueue( 'script', 'fnl-marquee-js', '/assets/js/marquee.js' );
	if ( $is_home || $is_pkg || $is_exp || $is_faq ) { fnl_child_enqueue( 'script', 'fnl-festival-js', '/assets/js/festival.js' ); }
	if ( $is_home ) {
		fnl_child_enqueue( 'script', 'fnl-compare-js', '/assets/js/compare.js' );
		fnl_child_enqueue( 'script', 'fnl-countdown-js', '/assets/js/countdown.js' );
	}
	if ( $is_lin ) { fnl_child_enqueue( 'script', 'fnl-roster-js', '/assets/js/roster.js' ); }
}, 20 );

add_filter( 'script_loader_tag', function( $tag, $handle ) {
	return 'fnl-marquee-js' === $handle ? str_replace( ' src', ' type="module" src', $tag ) : $tag;
}, 10, 2 );

add_action( 'wp_footer', function() {
	if ( is_front_page() || is_page( 'packages' ) || is_singular( 'package' ) ) {
		$m = FNL_CHILD_DIR . '/assets/dist-modals-packages.php';
		if ( file_exists( $m ) ) { include $m; }
	} elseif ( is_page( 'experience' ) ) {
		$m = FNL_CHILD_DIR . '/assets/dist-modals-experience.php';
		if ( file_exists( $m ) ) { include $m; }
	}
}, 20 );
`,
  'README.txt': `1. Copy fnl-custom-functions.php and inc/ into wp-content/themes/suki-child/
2. Add to suki-child/functions.php:
   require_once get_stylesheet_directory() . '/fnl-custom-functions.php';
3. In module-2-suki-child/migrator/, set .env and run:
   npm install && npm run sync-assets
4. Deploy suki-child (if remote), click Save Changes in Settings -> Permalinks, then run:
   npm run migrate-content && npm run health
5. Future client dist.zip updates:
   npm run update-dist:dry
   npm run update-dist
`,
});

writeFiles('module-2-suki-child/migrator', {
  'package.json': `{"name":"fnl-suki-child-migrator","version":"2.0.0","type":"module","scripts":{"sync-assets":"node 1-sync-assets.js","migrate-content":"node 2-migrate-content.js","migrate":"npm run sync-assets && npm run migrate-content","update-dist":"node 2-migrate-content.js --update","update-dist:dry":"node 2-migrate-content.js --update --dry-run","health":"node 3-check-health.js"},"dependencies":{"adm-zip":"^0.5.16","cheerio":"^1.0.0","dotenv":"^16.4.5","mime-types":"^2.1.35"}}
`,
  '.env.example': `SOURCE_DIST_ZIP=/Users/yourname/Downloads/new-dist.zip
# SOURCE_DIST_DIR=/Users/yourname/path/to/dist
THEME_DIR=/Users/yourname/Local Sites/your-suki-site/app/public/wp-content/themes/suki-child
WP_SITE_URL=http://your-suki-site.local
WP_USERNAME=your-wp-admin-username
WP_APP_PASSWORD=xxxx xxxx xxxx xxxx xxxx xxxx
`,
  'migration.config.json': `{"skipChromeBootstrap":true,"lineupCptEndpoint":"/performer","lineupTaxEndpoint":"/performer_category","cssFiles":["styles.css","festival.css","poster.css","countdown.css","desert-oracle.css","roster.css"],"jsFiles":["festival.js","compare.js","countdown.js","marquee.js","roster.js"],"packageDirs":["desert-oracle","paradise-club","players-club","cactus-club","diamond-deck","diamond-rail"]}
`,
  'lib/dist-source.js': DIST_SOURCE_JS,
  '1-sync-assets.js': makeSyncAssetsJs(true),
  '2-migrate-content.js': MIGRATE_CONTENT_JS,
  '3-check-health.js': CHECK_HEALTH_JS,
});

console.log('Build complete in:', OUT);
console.log('  1. fnl-build/module-1-fresh-setup/  (fear-and-laughing theme + migrator)');
console.log('  2. fnl-build/module-2-suki-child/   (suki-child-dropin + independent migrator)');
