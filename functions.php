<?php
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
	$fnl_group_fix = '.wp-block-group > .wp-block-group__inner-container { display: contents; }';
	wp_add_inline_style( 'fnl-styles', $fnl_group_fix );
	
	fnl_enqueue_if_exists( 'script', 'fnl-nav-js', '/assets/js/fnl-nav.js' );
	fnl_enqueue_if_exists( 'script', 'fnl-marquee-js', '/assets/js/marquee.js' );
	if ( $is_home || $is_pkg || $is_exp || $is_faq ) { fnl_enqueue_if_exists( 'script', 'fnl-festival-js', '/assets/js/festival.js' ); }
	if ( $is_home || $is_pkg || $is_exp || $is_faq ) {
	fnl_enqueue_if_exists( 'script', 'fnl-festival-js', '/assets/js/festival.js' );
	}
	if ( $is_home || $is_pkg || $is_exp ) {
		fnl_enqueue_if_exists( 'script', 'fnl-gallery-boost-js', '/assets/js/fnl-gallery-boost.js', array( 'fnl-festival-js' ) );
	}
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

