import test from 'node:test';
import assert from 'node:assert/strict';
import {
	CLIPBOARD_STORAGE_KEY,
	CLIPBOARD_TTL_MS,
	buildClipboardEntry,
	clearClipboardEntry,
	evaluateClipboardPaste,
	readClipboardEntry,
	writeClipboardEntry,
} from '../src/clipboard.js';
import { parseDocument, serializeDocument } from '../src/document.js';

function fakeStorage() {
	const store = new Map();
	return {
		getItem: ( key ) => ( store.has( key ) ? store.get( key ) : null ),
		setItem: ( key, value ) => store.set( key, String( value ) ),
		removeItem: ( key ) => store.delete( key ),
		store,
	};
}

test( 'buildClipboardEntry emits standard Gutenberg markup and strips anchor and legacy id', () => {
	const source = '<!-- wp:acf/hero {"name":"acf/hero","anchor":"fall-hero","herdStructuralId":"legacy-1","data":{"heading":"Welcome","_heading":"field_h"},"mode":"edit"} /-->';
	const [ block ] = parseDocument( source );

	const entry = buildClipboardEntry( block, {
		title: 'Hero Banner',
		summary: 'Welcome',
		postId: 42,
		now: () => 1_700_000_000_000,
	} );

	assert.ok( entry );
	assert.equal( entry.version, 1 );
	assert.equal( entry.blockName, 'acf/hero' );
	assert.equal( entry.title, 'Hero Banner' );
	assert.equal( entry.summary, 'Welcome' );
	assert.equal( entry.sourcePostId, 42 );
	assert.equal( entry.copiedAt, 1_700_000_000_000 );
	assert.match( entry.markup, /^<!-- wp:acf\/hero \{.*\} \/-->$/ );
	assert.ok( ! entry.markup.includes( 'fall-hero' ) );
	assert.ok( ! entry.markup.includes( 'herdStructuralId' ) );

	// Reparsing the clipboard markup must produce valid Gutenberg block attributes.
	const [ reparsed ] = parseDocument( entry.markup );
	assert.equal( reparsed.name, 'acf/hero' );
	assert.equal( reparsed.attributes.data.heading, 'Welcome' );
	assert.equal( reparsed.attributes.data._heading, 'field_h' );
	assert.equal( 'anchor' in reparsed.attributes, false );
	assert.equal( 'herdStructuralId' in reparsed.attributes, false );
} );

test( 'buildClipboardEntry respects duplication profiles and rejects blocked or unnamed blocks', () => {
	const [ hero ] = parseDocument(
		'<!-- wp:acf/hero {"name":"acf/hero","data":{"heading":"Keep","tracking_id":"abc","_tracking_id":"field_t"},"mode":"edit"} /-->'
	);

	const blocked = buildClipboardEntry( hero, {
		profiles: { 'acf/hero': { policy: 'blocked', message: 'Cannot copy.' } },
	} );
	assert.equal( blocked, null );

	const cleared = buildClipboardEntry( hero, {
		profiles: { 'acf/hero': { policy: 'safe', clear: [ 'tracking_id' ] } },
	} );
	assert.ok( cleared );
	const [ parsed ] = parseDocument( cleared.markup );
	assert.equal( parsed.attributes.data.heading, 'Keep' );
	assert.equal( 'tracking_id' in parsed.attributes.data, false );
	assert.equal( '_tracking_id' in parsed.attributes.data, false );

	assert.equal( buildClipboardEntry( { name: null, source: '<p>Freeform</p>' } ), null );
} );

test( 'clipboard storage persists entries, mirrors markup to system clipboard, and expires after TTL', () => {
	const storage = fakeStorage();
	let systemText = '';
	const systemClipboard = {
		writeText: ( text ) => {
			systemText = text;
			return Promise.resolve();
		},
	};
	const [ block ] = parseDocument(
		'<!-- wp:acf/callout {"name":"acf/callout","data":{"text":"Apply now","_text":"field_1"},"mode":"edit"} /-->'
	);
	const t0 = 1_700_000_000_000;
	const entry = buildClipboardEntry( block, { title: 'Callout', now: () => t0 } );

	assert.equal( writeClipboardEntry( entry, storage, systemClipboard ), true );
	assert.equal( systemText, entry.markup );
	assert.deepEqual( readClipboardEntry( storage, () => t0 + 1000 ), entry );

	// Expired entry is dropped and cleared from storage.
	assert.equal( readClipboardEntry( storage, () => t0 + CLIPBOARD_TTL_MS + 1 ), null );
	assert.equal( storage.getItem( CLIPBOARD_STORAGE_KEY ), null );

	// Malformed payload is safely ignored.
	storage.setItem( CLIPBOARD_STORAGE_KEY, '{not-json' );
	assert.equal( readClipboardEntry( storage ), null );

	clearClipboardEntry( storage );
	assert.equal( storage.getItem( CLIPBOARD_STORAGE_KEY ), null );
} );

test( 'evaluateClipboardPaste enforces page permissions and single-instance limits while minting fresh clientIds', () => {
	const [ block ] = parseDocument(
		'<!-- wp:acf/callout {"name":"acf/callout","data":{"text":"Apply now","_text":"field_1"},"mode":"edit"} /-->'
	);
	const entry = buildClipboardEntry( block, { title: 'Callout' } );
	const catalog = {
		'acf/callout': { title: 'Callout', registered: true, multiple: true, allowed: true },
		'acf/unique': { title: 'Unique', registered: true, multiple: false, allowed: true },
		'acf/forbidden': { title: 'Forbidden', registered: true, multiple: true, allowed: false },
	};

	const locked = evaluateClipboardPaste( entry, { catalog, templateLock: 'all' } );
	assert.equal( locked.ok, false );

	const policyBlocked = evaluateClipboardPaste( entry, {
		catalog,
		structuralPolicy: { blocks: { 'acf/callout': { insert: false } } },
	} );
	assert.equal( policyBlocked.ok, false );

	const unregistered = evaluateClipboardPaste(
		{ ...entry, blockName: 'acf/missing' },
		{ catalog }
	);
	assert.equal( unregistered.ok, false );

	const disallowed = evaluateClipboardPaste(
		{ ...entry, blockName: 'acf/forbidden' },
		{ catalog }
	);
	assert.equal( disallowed.ok, false );

	const singleInstance = evaluateClipboardPaste(
		{ ...entry, blockName: 'acf/unique', markup: '<!-- wp:acf/unique {"name":"acf/unique","data":{},"mode":"edit"} /-->' },
		{ catalog, counts: { 'acf/unique': 1 } }
	);
	assert.equal( singleInstance.ok, false );
	assert.equal( singleInstance.reason, 'Already added' );

	const first = evaluateClipboardPaste( entry, { catalog } );
	const second = evaluateClipboardPaste( entry, { catalog } );
	assert.equal( first.ok, true );
	assert.equal( second.ok, true );
	assert.notEqual( first.block.clientId, second.block.clientId );
	assert.equal( serializeDocument( [ first.block ] ), entry.markup );
	assert.equal( serializeDocument( [ second.block ] ), entry.markup );
} );
