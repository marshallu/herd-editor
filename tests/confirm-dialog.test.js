import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM( '<!doctype html><html><body></body></html>', { pretendToBeVisual: true } );
Object.assign( globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node } );
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createElement, createRoot } = await import( '@wordpress/element' );
const { act } = await import( 'react' );
const { ConfirmDialog } = await import( '../src/ui/ConfirmDialog.js' );

async function focusedLabel( props ) {
	const host = document.createElement( 'div' );
	document.body.append( host );
	const root = createRoot( host );
	await act( async () => root.render( createElement( ConfirmDialog, { title: 'Sure?', message: 'Really?', confirmLabel: 'Go', cancelLabel: 'Cancel', onConfirm() {}, onCancel() {}, ...props } ) ) );
	const label = document.activeElement?.textContent;
	await act( async () => root.unmount() );
	host.remove();
	return label;
}

test( 'a destructive confirmation opens with Cancel focused so Enter does not confirm it', async () => {
	assert.equal( await focusedLabel( { destructive: true } ), 'Cancel' );
} );

test( 'a non-destructive confirmation opens with its action focused', async () => {
	assert.equal( await focusedLabel( { destructive: false } ), 'Go' );
} );
