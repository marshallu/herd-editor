import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	DEFAULT_SPLIT_PERCENT,
	MAX_SPLIT_PERCENT,
	MIN_SPLIT_PERCENT,
	PREVIEW_DEBOUNCE_MS,
	buildPagePreviewParams,
	clampSplitPercent,
	parsePreviewMessage,
	previewRequestDelay,
	readSavedSplitPercent,
	saveSplitPercent,
	topLevelClientIds,
} from '../src/ui/LivePreviewPane.js';
import { parseDocument, serializeDocument } from '../src/document.js';

const livePreviewPhp = fileURLToPath( new URL( '../includes/herd-editor-live-preview.php', import.meta.url ) );
const screenPhp = readFileSync( new URL( '../includes/herd-editor-screen.php', import.meta.url ), 'utf8' );

function runPhp( snippet ) {
	const script = `
		define( 'ABSPATH', '/tmp/' );
		function add_action() {}
		function add_filter() {}
		function esc_attr( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES, 'UTF-8' ); }
		require_once ${ JSON.stringify( livePreviewPhp ) };
		${ snippet }
	`;
	return execFileSync( 'php', [ '-r', script ], { encoding: 'utf8' } );
}

test( 'split width helper clamps out-of-range values and persists cleanly', () => {
	assert.equal( clampSplitPercent( 10 ), MIN_SPLIT_PERCENT );
	assert.equal( clampSplitPercent( 90 ), MAX_SPLIT_PERCENT );
	assert.equal( clampSplitPercent( 'not-a-number' ), DEFAULT_SPLIT_PERCENT );
	assert.equal( clampSplitPercent( 48.36 ), 48.4 );

	const store = new Map();
	const fakeStorage = {
		getItem: ( k ) => ( store.has( k ) ? store.get( k ) : null ),
		setItem: ( k, v ) => store.set( k, String( v ) ),
	};
	assert.equal( readSavedSplitPercent( fakeStorage ), DEFAULT_SPLIT_PERCENT );
	assert.equal( saveSplitPercent( 52, fakeStorage ), 52 );
	assert.equal( readSavedSplitPercent( fakeStorage ), 52 );
	store.set( 'herd-editor-split-width', '5' );
	assert.equal( readSavedSplitPercent( fakeStorage ), MIN_SPLIT_PERCENT );
} );

test( 'topLevelClientIds matches named top-level Gutenberg blocks and leaves serialization unchanged', () => {
	const source = [
		'<!-- wp:acf/hero {"name":"acf/hero","data":{"heading":"Welcome"},"mode":"edit"} /-->',
		'',
		'<!-- wp:group -->',
		'<div class="wp-block-group"><!-- wp:paragraph --><p>Nested</p><!-- /wp:paragraph --></div>',
		'<!-- /wp:group -->',
		'',
		'<!-- wp:paragraph --><p>Tail</p><!-- /wp:paragraph -->',
	].join( '\n' );

	const blocks = parseDocument( source );
	const ids = topLevelClientIds( blocks );

	assert.equal( ids.length, 3 );
	assert.deepEqual(
		blocks.filter( ( b ) => b.name !== null ).map( ( b ) => b.clientId ),
		ids
	);
	assert.equal( serializeDocument( blocks ), source );
} );

test( 'parsePreviewMessage validates same-origin and rejects malformed payloads', () => {
	const origin = 'https://marshall.edu';
	assert.equal( parsePreviewMessage( { origin: 'https://evil.example', data: { type: 'herd-preview:select', clientId: 'herd-1' } }, origin ), null );
	assert.equal( parsePreviewMessage( { origin, data: { type: 'herd-preview:select', clientId: '   ' } }, origin ), null );
	assert.equal( parsePreviewMessage( { origin, data: { type: 'herd-preview:scroll', scrollY: -10 } }, origin ), null );
	assert.equal( parsePreviewMessage( { origin, data: { type: 'unknown' } }, origin ), null );

	assert.deepEqual(
		parsePreviewMessage( { origin, data: { type: 'herd-preview:ready' } }, origin ),
		{ type: 'herd-preview:ready' }
	);
	assert.deepEqual(
		parsePreviewMessage( { origin, data: { type: 'herd-preview:select', clientId: 'herd-2' } }, origin ),
		{ type: 'herd-preview:select', clientId: 'herd-2' }
	);
	assert.deepEqual(
		parsePreviewMessage( { origin, data: { type: 'herd-preview:scroll', scrollY: 420 } }, origin ),
		{ type: 'herd-preview:scroll', scrollY: 420 }
	);
} );

test( 'buildPagePreviewParams sends exact serialized content and reuses session token only when set', () => {
	const markup = '<!-- wp:acf/hero {"name":"acf/hero","data":{"title":"Hi"}} /-->';
	const first = buildPagePreviewParams( {
		postId: 42,
		nonce: 'abc123',
		content: markup,
		title: 'Admissions',
		clientIds: [ 'herd-1' ],
	} );
	assert.equal( first.get( 'action' ), 'herd_editor_create_page_preview' );
	assert.equal( first.get( 'postId' ), '42' );
	assert.equal( first.get( 'content' ), markup );
	assert.equal( first.get( 'title' ), 'Admissions' );
	assert.equal( first.get( 'clientIds' ), '["herd-1"]' );
	assert.equal( first.has( 'token' ), false );

	const second = buildPagePreviewParams( {
		postId: 42,
		nonce: 'abc123',
		content: markup,
		title: 'Admissions',
		clientIds: [ 'herd-1' ],
		token: 'existingtoken1234567890123456',
	} );
	assert.equal( second.get( 'token' ), 'existingtoken1234567890123456' );
} );

test( 'edits after a handled Refresh are debounced again', () => {
	assert.equal( previewRequestDelay( false, 0, 0 ), 0 );
	assert.equal( previewRequestDelay( true, 0, 0 ), PREVIEW_DEBOUNCE_MS );
	assert.equal( previewRequestDelay( true, 1, 0 ), 0 );
	assert.equal( previewRequestDelay( true, 1, 1 ), PREVIEW_DEBOUNCE_MS );
} );

test( 'a preview request that lands after a newer one does not overwrite its content', () => {
	const raw = runPhp( `
		define( 'MINUTE_IN_SECONDS', 60 );
		$GLOBALS['herd_transients'] = array();
		$GLOBALS['herd_passwords']  = 0;
		function get_transient( $k ) { return $GLOBALS['herd_transients'][ $k ] ?? false; }
		function set_transient( $k, $v ) { $GLOBALS['herd_transients'][ $k ] = $v; return true; }
		function wp_generate_password( $length ) { return str_pad( (string) ++$GLOBALS['herd_passwords'], $length, 'x' ); }
		function absint( $v ) { return abs( (int) $v ); }
		function wp_unslash( $v ) { return $v; }
		function sanitize_text_field( $v ) { return trim( (string) $v ); }
		function get_post( $id ) { return (object) array( 'ID' => $id ); }
		function herd_editor_supports_post() { return true; }
		function check_ajax_referer() { return true; }
		function current_user_can() { return true; }
		function get_current_user_id() { return 7; }
		function get_preview_post_link() { return 'https://example.test/?p=42&preview=true'; }
		function add_query_arg( $args, $url ) { return $url . '&' . http_build_query( $args ); }
		function wp_send_json_success( $data ) { $GLOBALS['herd_response'] = $data; }
		function herd_request( $seq, $content, $token = '' ) {
			$_POST = array( 'postId' => '42', 'nonce' => 'n', 'content' => $content, 'title' => '', 'clientIds' => '[]', 'seq' => (string) $seq, 'token' => $token );
			herd_editor_ajax_create_page_preview();
			return $GLOBALS['herd_response']['token'];
		}
		$token = herd_request( 1, 'first' );
		herd_request( 3, 'newest', $token );
		herd_request( 2, 'late', $token );
		$after_late = $GLOBALS['herd_transients'][ 'herd_page_preview_' . $token ]['content'];
		herd_request( 4, 'next', $token );
		$after_next = $GLOBALS['herd_transients'][ 'herd_page_preview_' . $token ]['content'];
		echo json_encode( compact( 'after_late', 'after_next' ) );
	` );
	const res = JSON.parse( raw );

	assert.equal( res.after_late, 'newest' );
	assert.equal( res.after_next, 'next' );
} );

test( 'a block that runs the_content itself does not stop top-level tracking for later blocks', () => {
	const raw = runPhp( `
		function get_post() { return (object) array( 'ID' => 10 ); }
		herd_editor_live_preview_state( array(
			'post_id'       => 10,
			'title'         => '',
			'content'       => '',
			'client_ids'    => array( 'herd-top-1', 'herd-top-2' ),
			'in_content'    => false,
			'content_depth' => 0,
			'depth'         => 0,
			'top_index'     => 0,
		) );

		herd_editor_live_preview_begin_content( '' );

		// The first block's template runs the_content on a field with a block in it.
		herd_editor_live_preview_track_block_open( array( 'blockName' => 'acf/intro' ) );
		herd_editor_live_preview_begin_content( '' );
		herd_editor_live_preview_track_block_open( array( 'blockName' => 'core/paragraph' ) );
		$nested = herd_editor_live_preview_annotate_block( '<p>Field</p>', array( 'blockName' => 'core/paragraph' ) );
		herd_editor_live_preview_end_content( '' );
		$top1 = herd_editor_live_preview_annotate_block( '<section>' . $nested . '</section>', array( 'blockName' => 'acf/intro' ) );

		herd_editor_live_preview_track_block_open( array( 'blockName' => 'acf/cta' ) );
		$top2 = herd_editor_live_preview_annotate_block( '<aside>Go</aside>', array( 'blockName' => 'acf/cta' ) );

		herd_editor_live_preview_end_content( '' );
		$in_content = herd_editor_live_preview_state()['in_content'];
		echo json_encode( compact( 'nested', 'top1', 'top2', 'in_content' ) );
	` );
	const res = JSON.parse( raw );

	assert.equal( res.nested, '<p>Field</p>' );
	assert.equal( res.top1, '<section data-herd-preview-block="herd-top-1"><p>Field</p></section>' );
	assert.equal( res.top2, '<aside data-herd-preview-block="herd-top-2">Go</aside>' );
	assert.equal( res.in_content, false );
} );

test( 'PHP live preview annotates visible block root tags, skips style/script, and marks hidden blocks', () => {
	const raw = runPhp( `
		$out = array(
			'sanitized' => herd_editor_live_preview_sanitize_client_ids( json_encode( array( 'herd-1', 'bad"id', 'herd_2', 123, '' ) ) ),
			'section'   => herd_editor_live_preview_annotate_markup( '<section class="hero"><h1>Hi</h1></section>', 'herd-1' ),
			'leading'   => herd_editor_live_preview_annotate_markup( "<!-- comment -->\\n<style>.x{color:red}</style><div class=\\"band\\">Body</div>", 'herd-2' ),
			'hidden'    => herd_editor_live_preview_annotate_markup( '   ', 'herd-3' ),
			'plain'     => herd_editor_live_preview_annotate_markup( 'Plain text only', 'herd-4' ),
			'invalid'   => herd_editor_live_preview_annotate_markup( '<p>Keep</p>', 'bad"quote' ),
			'idem'      => herd_editor_live_preview_annotate_markup( '<p data-herd-preview-block="herd-1">Keep</p>', 'herd-1' ),
		);
		echo json_encode( $out );
	` );
	const res = JSON.parse( raw );

	assert.deepEqual( res.sanitized, [ 'herd-1', 'herd_2' ] );
	assert.equal( res.section, '<section data-herd-preview-block="herd-1" class="hero"><h1>Hi</h1></section>' );
	assert.equal( res.leading, '<!-- comment -->\n<style>.x{color:red}</style><div data-herd-preview-block="herd-2" class="band">Body</div>' );
	assert.equal( res.hidden, '<span data-herd-preview-block="herd-3" data-herd-preview-hidden="1" hidden></span>' );
	assert.equal( res.plain, '<div data-herd-preview-block="herd-4" data-herd-preview-wrapper="1">Plain text only</div>' );
	assert.equal( res.invalid, '<p>Keep</p>' );
	assert.equal( res.idem, '<p data-herd-preview-block="herd-1">Keep</p>' );
} );

test( 'PHP live preview depth tracker annotates only top-level blocks inside the_content', () => {
	const raw = runPhp( `
		herd_editor_live_preview_state( array(
			'post_id'    => 10,
			'title'      => 'Preview Title',
			'content'    => '',
			'client_ids' => array( 'herd-top-1', 'herd-top-2' ),
			'in_content' => false,
			'depth'      => 0,
			'top_index'  => 0,
		) );

		// Header block outside the_content must not be annotated or consume top_index.
		herd_editor_live_preview_track_block_open( array( 'blockName' => 'core/navigation' ) );
		$header = herd_editor_live_preview_annotate_block( '<nav>Site Nav</nav>', array( 'blockName' => 'core/navigation' ) );

		// Enter content scope.
		$state = herd_editor_live_preview_state();
		$state['in_content'] = true;
		herd_editor_live_preview_state( $state );

		// Top-level group with nested paragraph.
		herd_editor_live_preview_track_block_open( array( 'blockName' => 'core/group' ) );
		herd_editor_live_preview_track_block_open( array( 'blockName' => 'core/paragraph' ) );
		$inner = herd_editor_live_preview_annotate_block( '<p>Inner</p>', array( 'blockName' => 'core/paragraph' ) );
		$top1  = herd_editor_live_preview_annotate_block( '<div class="grp">' . $inner . '</div>', array( 'blockName' => 'core/group' ) );

		// Second top-level block.
		herd_editor_live_preview_track_block_open( array( 'blockName' => 'acf/cta' ) );
		$top2 = herd_editor_live_preview_annotate_block( '<section class="cta">Go</section>', array( 'blockName' => 'acf/cta' ) );

		echo json_encode( compact( 'header', 'inner', 'top1', 'top2' ) );
	` );
	const res = JSON.parse( raw );

	assert.equal( res.header, '<nav>Site Nav</nav>' );
	assert.equal( res.inner, '<p>Inner</p>' );
	assert.equal( res.top1, '<div data-herd-preview-block="herd-top-1" class="grp"><p>Inner</p></div>' );
	assert.equal( res.top2, '<section data-herd-preview-block="herd-top-2" class="cta">Go</section>' );
} );

test( 'screen template keeps #herd-live-preview-slot hidden by default and leaves #herd-rail inside form#post', () => {
	const formStart = screenPhp.indexOf( '<form id="post"' );
	const formEnd = screenPhp.indexOf( '</form>' );
	const slotIndex = screenPhp.indexOf( 'id="herd-live-preview-slot"' );
	const railIndex = screenPhp.indexOf( 'id="herd-rail"' );

	assert.ok( slotIndex > formStart && slotIndex < formEnd, '#herd-live-preview-slot must sit inside form#post' );
	assert.ok( railIndex > slotIndex && railIndex < formEnd, '#herd-rail must remain inside form#post after the preview slot' );
	assert.match( screenPhp, /id="herd-live-preview-slot"\s+hidden/ );
} );

test( 'both block and full-page previews print reveal-on-scroll CSS so animated blocks stay visible', () => {
	const pluginPhp = readFileSync( new URL( '../herd-editor.php', import.meta.url ), 'utf8' );
	const livePhp = readFileSync( new URL( '../includes/herd-editor-live-preview.php', import.meta.url ), 'utf8' );

	assert.match( pluginPhp, /function herd_editor_preview_reveal_css\(\)/ );
	assert.match( pluginPhp, /\[data-animate\]/ );
	assert.match( pluginPhp, /\[data-animate-group\]>\*/ );
	assert.match( pluginPhp, /\[data-animate\] \.opacity-0/ );
	assert.match( pluginPhp, /\[x-intersect\]/ );
	assert.match( pluginPhp, /herd_editor_render_preview_frame[\s\S]*?herd_editor_preview_reveal_css\(\)/ );
	assert.match( livePhp, /herd_editor_live_preview_bridge_markup[\s\S]*?herd_editor_preview_reveal_css\(\)/ );
} );
