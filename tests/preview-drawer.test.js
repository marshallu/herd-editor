import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
	PREVIEW_CACHE_TTL_MS,
	clearPreviewCache,
	getCachedPreview,
	previewCacheKey,
	setCachedPreview,
} from '../src/ui/PreviewDrawer.js';
import { inserterPreviewMode } from '../src/ui/Inserter.js';

const pluginPhp = fileURLToPath( new URL( '../herd-editor.php', import.meta.url ) );

test( 'preview cache key is independent of viewport changes', () => {
	const preview = { key: 'block-1', context: { postType: 'page', theme: '1.2.3' } };
	assert.equal( previewCacheKey( preview ), 'block-1-{"postType":"page","theme":"1.2.3"}' );
	assert.equal( previewCacheKey( { ...preview, viewport: 'mobile' } ), previewCacheKey( preview ) );
} );

test( 'preview cache serves fresh entries and expires them before the server transient TTL', () => {
	clearPreviewCache();
	const key = previewCacheKey( { key: 'block-2', context: { postType: 'page' } } );
	const t0 = 1_700_000_000_000;
	setCachedPreview( key, { frameUrl: '/?p=42&preview=true&herd_block_preview=abc', empty: false, description: 'Alternating image and text.' }, t0 );

	const hit = getCachedPreview( key, t0 + PREVIEW_CACHE_TTL_MS - 1 );
	assert.equal( hit?.frameUrl, '/?p=42&preview=true&herd_block_preview=abc' );
	assert.equal( hit?.empty, false );
	assert.equal( hit?.description, 'Alternating image and text.' );

	const expired = getCachedPreview( key, t0 + PREVIEW_CACHE_TTL_MS );
	assert.equal( expired, null );
	clearPreviewCache();
} );

test( 'inserterPreviewMode prefers static previewImage, then exampleData, then on-demand', () => {
	assert.equal( inserterPreviewMode( null ), 'none' );
	assert.equal(
		inserterPreviewMode( { previewImage: 'https://example.test/hero.png', exampleData: { title: 'Hi' } } ),
		'image'
	);
	assert.equal(
		inserterPreviewMode( { previewImage: '', exampleData: { title: 'Hi' } } ),
		'example'
	);
	assert.equal(
		inserterPreviewMode( { previewImage: '', exampleData: {} } ),
		'ondemand'
	);
	assert.equal(
		inserterPreviewMode( { previewImage: '', exampleData: null } ),
		'ondemand'
	);
} );

test( 'PHP herd_editor_block_preview_meta extracts exampleData, previewImage, and applies preview image filter', () => {
	const script = `
		$code = file_get_contents(${ JSON.stringify( pluginPhp ) });
		preg_match('/function herd_editor_block_preview_meta\\(.*?\\n\\}/s', $code, $m);
		function apply_filters($tag, $value, ...$args) {
			if ($tag === 'herd_editor_block_preview_image' && $args[0] === 'acf/filtered') {
				return 'https://example.test/from-filter.webp';
			}
			if ($tag === 'herd_editor_block_preview_image' && $args[0] === 'acf/unsafe') {
				return 'javascript:alert(1)';
			}
			return $value;
		}
		function esc_url_raw($url) {
			$url = trim((string) $url);
			if (preg_match('/^(https?:\\/\\/|\\/)/i', $url)) {
				return $url;
			}
			return '';
		}
		eval($m[0]);
		$both = (object) array('example' => array('attributes' => array('data' => array(
			'preview_image' => 'https://example.test/card.png',
			'heading' => 'Sample',
		))));
		$imgOnly = (object) array('example' => array('attributes' => array('data' => array(
			'preview_image' => '/wp-content/themes/site/hero.png',
		))));
		$none = (object) array('example' => null);
		echo json_encode(array(
			'both' => herd_editor_block_preview_meta('acf/cards', $both),
			'imgOnly' => herd_editor_block_preview_meta('acf/hero', $imgOnly),
			'filtered' => herd_editor_block_preview_meta('acf/filtered', $none),
			'unsafe' => herd_editor_block_preview_meta('acf/unsafe', $none),
		));
	`;
	const result = JSON.parse( execFileSync( 'php', [ '-r', script ], { encoding: 'utf8' } ) );
	assert.deepEqual( result.both, {
		exampleData: { heading: 'Sample' },
		previewImage: 'https://example.test/card.png',
	} );
	assert.deepEqual( result.imgOnly, {
		exampleData: null,
		previewImage: '/wp-content/themes/site/hero.png',
	} );
	assert.deepEqual( result.filtered, {
		exampleData: null,
		previewImage: 'https://example.test/from-filter.webp',
	} );
	assert.deepEqual( result.unsafe, {
		exampleData: null,
		previewImage: '',
	} );
} );
