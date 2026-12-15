import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	DEFAULT_SPLIT_PERCENT,
	MAX_SPLIT_PERCENT,
	MIN_SPLIT_PERCENT,
	buildPagePreviewParams,
	clampSplitPercent,
	parsePreviewMessage,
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
