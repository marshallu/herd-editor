import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { normalizeRichTextHtml, sanitizeInlineHtml } from '../src/ui/InlineRichText.js';

const { document: doc } = new JSDOM( '<!doctype html><html><body></body></html>' ).window;

test( 'normalizes browser empty-editor artifacts to an empty string', () => {
	assert.equal( normalizeRichTextHtml( '' ), '' );
	assert.equal( normalizeRichTextHtml( '<br>' ), '' );
	assert.equal( normalizeRichTextHtml( '<br />' ), '' );
	assert.equal( normalizeRichTextHtml( '  &nbsp; <br> ' ), '' );
	assert.equal( normalizeRichTextHtml( 'Hello <strong>world</strong>' ), 'Hello <strong>world</strong>' );
} );

test( 'sanitizes pasted inline HTML while preserving standard inline formatting and safe links', () => {
	const dirty = '<div onclick="evil()"><p>Hello <strong style="color:red">bold</strong> and <a href="https://marshall.edu" target="_blank" onclick="x()">Marshall</a><script>alert(1)</script></p></div>';
	assert.equal(
		sanitizeInlineHtml( dirty, doc ),
		'Hello <strong>bold</strong> and <a href="https://marshall.edu" target="_blank">Marshall</a>'
	);
} );

test( 'strips javascript: URLs from inline links', () => {
	const dirty = '<a href="javascript:alert(1)">Click</a>';
	assert.equal( sanitizeInlineHtml( dirty, doc ), '<a>Click</a>' );
} );
