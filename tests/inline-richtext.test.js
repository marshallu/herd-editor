import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM( '<!doctype html><html><body></body></html>', { pretendToBeVisual: true } );
Object.assign( globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node } );
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createElement, createRoot } = await import( '@wordpress/element' );
const { act } = await import( 'react' );
const { InlineRichText, normalizeInlineHtml, normalizeRichTextHtml, sanitizeLinkUrl } = await import( '../src/ui/InlineRichText.js' );

/* Markup Gutenberg writes into a paragraph, in Gutenberg's own spelling. */
const GUTENBERG = 'See <a href="https://marshall.edu/x" data-type="page" data-id="12">x</a>, '
	+ '<mark style="background-color:rgba(0,0,0,0)" class="has-inline-color has-vivid-red-color">red</mark>'
	+ '<sup data-fn="a1b2" class="fn"><a href="#a1b2" id="a1b2-link">1</a></sup> '
	+ '<img class="wp-image-5" style="width:20px" src="https://x/y.png" alt=""> it&#8217;s<br />next';

async function mount( props ) {
	const host = document.createElement( 'div' );
	document.body.appendChild( host );
	const changes = [];
	const root = createRoot( host );
	await act( async () => root.render( createElement( InlineRichText, { onChange: ( value ) => changes.push( value ), ...props } ) ) );
	const box = host.querySelector( '[contenteditable]' );
	const fire = ( type, init = {} ) => act( async () => {
		box.dispatchEvent( new dom.window[ type === 'keydown' ? 'KeyboardEvent' : ( type === 'focusout' ? 'FocusEvent' : 'Event' ) ]( type, { bubbles: true, cancelable: true, ...init } ) );
	} );
	return { box, changes, fire, unmount: () => act( async () => root.unmount() ) };
}

test( 'normalizes browser empty-editor artifacts to an empty string', () => {
	assert.equal( normalizeRichTextHtml( '' ), '' );
	assert.equal( normalizeRichTextHtml( '<br>' ), '' );
	assert.equal( normalizeRichTextHtml( '<br />' ), '' );
	assert.equal( normalizeRichTextHtml( '  &nbsp; <br> ' ), '' );
	assert.equal( normalizeRichTextHtml( 'Hello <strong>world</strong>' ), 'Hello <strong>world</strong>' );
} );

test( 'bold and italic are written as Gutenberg writes them, attributes and neighbours kept', () => {
	assert.equal(
		normalizeInlineHtml( '<b>a</b> <i class="k">b</i> <mark class="has-inline-color">c</mark> <bdi>d</bdi>', document ),
		'<strong>a</strong> <em class="k">b</em> <mark class="has-inline-color">c</mark> <bdi>d</bdi>'
	);
} );

test( 'leaving a paragraph without editing it changes nothing', async () => {
	const { box, changes, fire, unmount } = await mount( { value: GUTENBERG } );
	const before = box.innerHTML;
	await fire( 'focusout' );
	assert.deepEqual( changes, [] );
	assert.equal( box.innerHTML, before );
	await unmount();
} );

test( 'an edit keeps the Gutenberg markup around it', async () => {
	const { box, changes, fire, unmount } = await mount( { value: GUTENBERG } );
	box.insertAdjacentText( 'beforeend', '!' );
	await fire( 'input' );
	await fire( 'focusout' );
	assert.equal( changes.length, 1 );
	for ( const kept of [ 'data-type="page"', 'data-id="12"', 'has-vivid-red-color', 'data-fn="a1b2"', 'id="a1b2-link"', 'class="wp-image-5"' ] ) {
		assert.ok( changes[ 0 ].includes( kept ), `kept ${ kept }` );
	}
	assert.ok( changes[ 0 ].endsWith( 'next!' ) );
	await unmount();
} );

test( 'a browser <b> is emitted as <strong> and settled in the DOM on blur', async () => {
	const { box, changes, fire, unmount } = await mount( { value: 'plain' } );
	box.innerHTML = '<b>plain</b>';
	await fire( 'input' );
	assert.deepEqual( changes, [ '<strong>plain</strong>' ] );
	await fire( 'focusout' );
	assert.equal( box.innerHTML, '<strong>plain</strong>' );
	assert.equal( changes.length, 1 );
	await unmount();
} );

test( 'Enter never lets the browser nest a block element inside the paragraph', async () => {
	for ( const singleLine of [ false, true ] ) {
		const { fire, unmount } = await mount( { value: 'one', singleLine } );
		let prevented = null;
		// After React's root listener, which is where the handler runs.
		const listen = ( event ) => { prevented = event.defaultPrevented; };
		document.addEventListener( 'keydown', listen );
		await fire( 'keydown', { key: 'Enter' } );
		document.removeEventListener( 'keydown', listen );
		assert.equal( prevented, true, `singleLine: ${ singleLine }` );
		await unmount();
	}
} );

test( 'sanitizeLinkUrl blocks unsafe schemes and preserves normal URLs', () => {
	assert.equal( sanitizeLinkUrl( 'https://marshall.edu/apply' ), 'https://marshall.edu/apply' );
	assert.equal( sanitizeLinkUrl( '/admissions#dates' ), '/admissions#dates' );
	assert.equal( sanitizeLinkUrl( 'mailto:info@marshall.edu' ), 'mailto:info@marshall.edu' );
	assert.equal( sanitizeLinkUrl( 'javascript:alert(1)' ), '' );
	assert.equal( sanitizeLinkUrl( '  DATA:text/html,<script>' ), '' );
	assert.equal( sanitizeLinkUrl( '   ' ), '' );
} );

test( 'inline link bar edits an existing link without calling window.prompt', async () => {
	let prompted = false;
	dom.window.prompt = () => { prompted = true; return 'https://bad.example'; };
	const host = document.createElement( 'div' );
	document.body.appendChild( host );
	const changes = [];
	const root = createRoot( host );
	await act( async () => root.render( createElement( InlineRichText, {
		value: 'Read <a href="https://marshall.edu/old" data-type="page">guide</a> now',
		onChange: ( value ) => changes.push( value ),
	} ) ) );
	const anchor = host.querySelector( 'a' );
	const range = document.createRange();
	range.selectNodeContents( anchor.firstChild );
	const selection = dom.window.getSelection();
	selection.removeAllRanges();
	selection.addRange( range );

	const linkButton = Array.from( host.querySelectorAll( 'button' ) ).find( ( button ) => button.textContent === 'Link' );
	await act( async () => linkButton.click() );
	assert.equal( prompted, false );
	const input = host.querySelector( '.herd-richtext__linkinput' );
	assert.equal( input.value, 'https://marshall.edu/old' );

	const valueSetter = Object.getOwnPropertyDescriptor( dom.window.HTMLInputElement.prototype, 'value' ).set;
	await act( async () => {
		valueSetter.call( input, 'https://marshall.edu/new' );
		input.dispatchEvent( new dom.window.Event( 'input', { bubbles: true } ) );
	} );
	const applyButton = Array.from( host.querySelectorAll( 'button' ) ).find( ( button ) => button.textContent === 'Apply' );
	await act( async () => applyButton.click() );

	assert.equal( host.querySelector( '.herd-richtext__linkinput' ), null );
	assert.equal( changes.length, 1 );
	assert.ok( changes[ 0 ].includes( 'href="https://marshall.edu/new"' ) );
	assert.ok( changes[ 0 ].includes( 'data-type="page"' ) );
	await act( async () => root.unmount() );
} );
