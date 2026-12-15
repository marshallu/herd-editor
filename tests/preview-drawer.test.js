import test from 'node:test';
import assert from 'node:assert/strict';
import {
	PREVIEW_CACHE_TTL_MS,
	clearPreviewCache,
	getCachedPreview,
	previewCacheKey,
	setCachedPreview,
} from '../src/ui/PreviewDrawer.js';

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
