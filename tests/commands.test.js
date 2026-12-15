import test from 'node:test';
import assert from 'node:assert/strict';
import { availableCommands, buildPaletteGroups, classifyEditorShortcut, createCommandRegistry } from '../src/ui/commands.js';

test( 'command registry only offers selected-block commands permitted by context', () => {
	const commands = createCommandRegistry( {} );
	const labels = availableCommands( commands, { canInsert: true, canPaste: true, validationCount: 0, selected: { canInsertAround: true, canDuplicate: true, canCopy: true, canDelete: false, canMove: true, canPreview: false, canVisibility: true } } ).map( ( command ) => command.id );
	assert.ok( labels.includes( 'insert-above' ) && labels.includes( 'insert-below' ) );
	assert.ok( labels.includes( 'duplicate' ) && labels.includes( 'copy' ) && labels.includes( 'paste' ) && labels.includes( 'move' ) && labels.includes( 'toggle-visibility' ) );
	assert.ok( labels.includes( 'toggle-outline' ) );
	assert.ok( !labels.includes( 'delete' ) && !labels.includes( 'preview' ) );

	const withoutClipboard = availableCommands( commands, { canInsert: true, canPaste: false, validationCount: 0, selected: { canInsertAround: false, canCopy: false } } ).map( ( command ) => command.id );
	assert.ok( ! withoutClipboard.includes( 'paste' ) && ! withoutClipboard.includes( 'copy' ) );
	assert.ok( ! withoutClipboard.includes( 'insert-above' ) && ! withoutClipboard.includes( 'insert-below' ) );
} );

test( 'buildPaletteGroups combines actions, jump-to-block, insertable blocks, and sidebar panels with contiguous indexes', () => {
	const ran = [];
	const commands = createCommandRegistry( {
		toggleOutline: () => ran.push( 'outline' ),
	} );
	const blocks = [
		{ clientId: 'b1', name: 'acf/hero', title: 'Hero Banner', summary: 'Welcome Fall 2026', anchor: 'fall-hero', hidden: false },
		{ clientId: 'b2', name: 'acf/cards', title: 'Cards Collection', summary: '3 cards', anchor: '', hidden: true },
	];
	const catalog = {
		'acf/hero': { title: 'Hero Banner', group: 'Layout', description: 'Full-width header', keywords: [ 'banner' ], registered: true, multiple: false },
		'acf/cards': { title: 'Cards Collection', group: 'Content', description: 'Multi-column card grid', keywords: [ 'grid' ], registered: true, multiple: true },
		'acf/cta': { title: 'Call to Action', group: 'Content', description: 'Prominent strip', keywords: [ 'cta', 'button' ], registered: true, multiple: true },
		'acf/hidden-type': { title: 'Internal Only', group: 'Content', registered: true, inserter: false },
	};
	const panels = [
		{ id: 'publish', label: 'Publish', active: true },
		{ id: 'history', label: 'History', active: false },
	];

	// Empty query shows actions, page blocks, favorite quick inserts, and panels (omitting full catalog dump).
	const initial = buildPaletteGroups( {
		commands,
		context: { canInsert: true },
		blocks,
		catalog,
		counts: { 'acf/hero': 1 },
		favorites: [ 'acf/hero', 'acf/cards' ],
		panels,
		query: '',
		onJumpToBlock: ( id ) => ran.push( `jump:${ id }` ),
		onInsertBlock: ( name ) => ran.push( `insert:${ name }` ),
		onOpenPanel: ( id ) => ran.push( `panel:${ id }` ),
	} );
	assert.deepEqual( initial.groups.map( ( g ) => g.id ), [ 'actions', 'blocks', 'insert', 'panels' ] );
	// acf/hero is already at its single-instance limit, so only acf/cards appears in quick insert.
	assert.deepEqual( initial.groups.find( ( g ) => g.id === 'insert' ).items.map( ( i ) => i.id ), [ 'insert-acf/cards' ] );
	assert.deepEqual( initial.flat.map( ( i ) => i.index ), initial.flat.map( ( _, idx ) => idx ) );

	// Anchor search finds the exact block.
	const byAnchor = buildPaletteGroups( {
		commands,
		context: { canInsert: true },
		blocks,
		catalog,
		panels,
		query: '#fall-hero',
		onJumpToBlock: ( id ) => ran.push( `jump:${ id }` ),
		onInsertBlock: ( name ) => ran.push( `insert:${ name }` ),
		onOpenPanel: ( id ) => ran.push( `panel:${ id }` ),
	} );
	assert.equal( byAnchor.flat.length, 1 );
	assert.equal( byAnchor.flat[ 0 ].id, 'jump-b1' );
	byAnchor.flat[ 0 ].run();

	// Multi-token insert query finds matching non-favorite block and ignores inserter:false / blocked policy.
	const byInsert = buildPaletteGroups( {
		commands,
		context: { canInsert: true },
		blocks,
		catalog,
		structuralPolicy: { blocks: { 'acf/cards': { insert: false } } },
		panels,
		query: 'insert cta',
		onJumpToBlock: ( id ) => ran.push( `jump:${ id }` ),
		onInsertBlock: ( name ) => ran.push( `insert:${ name }` ),
		onOpenPanel: ( id ) => ran.push( `panel:${ id }` ),
	} );
	assert.deepEqual( byInsert.flat.map( ( i ) => i.id ), [ 'insert-acf/cta' ] );
	byInsert.flat[ 0 ].run();

	// Panel search opens the requested rail tab.
	const byPanel = buildPaletteGroups( {
		commands,
		context: { canInsert: false },
		blocks,
		catalog,
		panels,
		query: 'publish panel',
		onJumpToBlock: ( id ) => ran.push( `jump:${ id }` ),
		onInsertBlock: ( name ) => ran.push( `insert:${ name }` ),
		onOpenPanel: ( id ) => ran.push( `panel:${ id }` ),
	} );
	assert.deepEqual( byPanel.flat.map( ( i ) => i.id ), [ 'panel-publish' ] );
	byPanel.flat[ 0 ].run();

	assert.deepEqual( ran, [ 'jump:b1', 'insert:acf/cta', 'panel:publish' ] );
} );

test( 'editor shortcuts classify save everywhere and keep text-field undo native', () => {
	const inputTarget = { closest: () => ( {} ), isContentEditable: false };
	const rowTarget = { closest: () => null, isContentEditable: false };
	assert.equal( classifyEditorShortcut( { key: 's', metaKey: true, target: inputTarget } ), 'save' );
	assert.equal( classifyEditorShortcut( { key: 's', ctrlKey: true, target: rowTarget } ), 'save' );
	assert.equal( classifyEditorShortcut( { key: 'z', metaKey: true, target: rowTarget } ), 'undo' );
	assert.equal( classifyEditorShortcut( { key: 'z', metaKey: true, shiftKey: true, target: rowTarget } ), 'redo' );
	assert.equal( classifyEditorShortcut( { key: 'y', ctrlKey: true, target: rowTarget } ), 'redo' );
	assert.equal( classifyEditorShortcut( { key: 'z', metaKey: true, target: inputTarget } ), null );
	assert.equal( classifyEditorShortcut( { key: 'z', ctrlKey: true, shiftKey: true, target: inputTarget } ), null );
	assert.equal( classifyEditorShortcut( { key: 'z', metaKey: true, target: { isContentEditable: true } } ), null );
} );
