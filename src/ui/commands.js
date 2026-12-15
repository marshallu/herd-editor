/** A small declarative command registry. Consumers (rows, shortcuts and palette)
 * ask the same availability predicate, so a disabled row action cannot be
 * reached through a keyboard shortcut. */
import { canAddBlock } from '../adapters.js';
import { iconOf, titleFor } from './blocks.js';

export function command( definition ) {
	return { id: definition.id, label: definition.label, shortcut: definition.shortcut || '', available: definition.available || ( () => true ), run: definition.run };
}

export function availableCommands( commands, context = {} ) {
	return commands.filter( ( item ) => item.available( context ) );
}

/** Whether a keyboard event originated inside a text-entry control. */
export function isEditableTarget( target ) {
	if ( ! target ) return false;
	if ( target.isContentEditable ) return true;
	return Boolean( target.closest?.( 'input, textarea, select, [contenteditable="true"], [contenteditable=""], .mce-content-body' ) );
}

/**
 * Classify global editor keyboard shortcuts without hijacking native field undo.
 *
 * Save (`Cmd/Ctrl+S`) works anywhere on the screen. Undo/redo (`Cmd/Ctrl+Z`,
 * `Cmd/Ctrl+Shift+Z`, `Ctrl+Y`) apply only when focus is outside text inputs
 * so typing undo inside ACF fields and the title stays native.
 *
 * @param {KeyboardEvent} event Keydown event.
 * @return {'save'|'undo'|'redo'|null} Matched shortcut action, or null.
 */
export function classifyEditorShortcut( event ) {
	if ( ! event || event.defaultPrevented || event.altKey ) return null;
	const mod = Boolean( event.metaKey || event.ctrlKey );
	if ( ! mod ) return null;
	const key = String( event.key || '' ).toLowerCase();
	if ( key === 's' && ! event.shiftKey ) return 'save';
	if ( isEditableTarget( event.target ) ) return null;
	if ( key === 'z' ) return event.shiftKey ? 'redo' : 'undo';
	if ( key === 'y' && event.ctrlKey && ! event.metaKey && ! event.shiftKey ) return 'redo';
	return null;
}

export function createCommandRegistry( actions ) {
	return [
		command( { id: 'find-blocks', label: 'Find blocks', shortcut: '/', run: actions.find } ),
		command( { id: 'toggle-outline', label: 'Toggle document outline', run: actions.toggleOutline } ),
		command( { id: 'toggle-live-preview', label: 'Toggle live split-screen preview', run: actions.toggleLivePreview } ),
		command( { id: 'insert', label: 'Insert a block', available: ( context ) => !! context.canInsert, run: actions.insert } ),
		command( { id: 'insert-above', label: 'Insert block above selected', available: ( context ) => !! context.canInsert && !! context.selected?.canInsertAround, run: actions.insertAbove } ),
		command( { id: 'insert-below', label: 'Insert block below selected', available: ( context ) => !! context.canInsert && !! context.selected?.canInsertAround, run: actions.insertBelow } ),
		command( { id: 'expand-all', label: 'Expand all blocks', run: actions.expandAll } ),
		command( { id: 'collapse-all', label: 'Collapse all blocks', run: actions.collapseAll } ),
		command( { id: 'duplicate', label: 'Duplicate selected block', available: ( context ) => !! context.selected?.canDuplicate, run: actions.duplicate } ),
		command( { id: 'copy', label: 'Copy selected block for pasting across pages', available: ( context ) => !! context.selected?.canCopy, run: actions.copy } ),
		command( { id: 'paste', label: 'Paste copied block', available: ( context ) => !! context.canPaste, run: actions.paste } ),
		command( { id: 'delete', label: 'Delete selected block', available: ( context ) => !! context.selected?.canDelete, run: actions.remove } ),
		command( { id: 'move', label: 'Move selected block', available: ( context ) => !! context.selected?.canMove, run: actions.move } ),
		command( { id: 'preview', label: 'Preview selected block', available: ( context ) => !! context.selected?.canPreview, run: actions.preview } ),
		command( { id: 'toggle-visibility', label: 'Toggle selected block visibility', available: ( context ) => !! context.selected?.canVisibility, run: actions.toggleVisibility } ),
		command( { id: 'next-validation', label: 'Next validation result', available: ( context ) => !! context.validationCount, run: actions.nextValidation } ),
		command( { id: 'history', label: 'Open revision history', run: actions.history } ),
	];
}

function matchesAllTerms( haystack, terms ) {
	if ( ! terms.length ) return true;
	const normalized = haystack.toLowerCase();
	return terms.every( ( token ) => normalized.includes( token ) );
}

/**
 * Build grouped, flat-indexed results for the power-user Command Palette:
 * editor actions, jumping to any block on the page, inserting any eligible ACF
 * block directly, and switching visible sidebar rail panels.
 */
export function buildPaletteGroups( {
	commands = [],
	context = {},
	blocks = [],
	catalog = {},
	counts = {},
	favorites = [],
	structuralPolicy = {},
	panels = [],
	query = '',
	onJumpToBlock = null,
	onInsertBlock = null,
	onOpenPanel = null,
} ) {
	const terms = String( query || '' ).trim().toLowerCase().split( /\s+/ ).filter( Boolean );
	const groups = [];
	const flat = [];

	const pushGroup = ( id, label, rawItems ) => {
		if ( ! rawItems.length ) return;
		const items = rawItems.map( ( item ) => {
			const indexed = { ...item, index: flat.length };
			flat.push( indexed );
			return indexed;
		} );
		groups.push( { id, label, items } );
	};

	const actionItems = availableCommands( commands, context )
		.filter( ( item ) => matchesAllTerms( `${ item.label } ${ item.id } ${ item.shortcut }`, terms ) )
		.map( ( item ) => ( {
			id: `cmd-${ item.id }`,
			kind: 'action',
			label: item.label,
			shortcut: item.shortcut,
			run: item.run,
		} ) );
	pushGroup( 'actions', 'Actions', actionItems );

	if ( onJumpToBlock && blocks.length ) {
		const jumpItems = blocks
			.filter( ( entry ) => matchesAllTerms(
				`${ entry.title } ${ entry.summary || '' } ${ entry.name || '' } ${ entry.anchor ? `#${ entry.anchor } ${ entry.anchor }` : '' } ${ entry.hidden ? 'hidden' : '' } jump block`,
				terms
			) )
			.map( ( entry ) => ( {
				id: `jump-${ entry.clientId }`,
				kind: 'block',
				label: entry.title,
				subtitle: entry.summary || '',
				anchor: entry.anchor || '',
				hidden: Boolean( entry.hidden ),
				warning: entry.hasError ? 'Needs attention' : '',
				icon: entry.icon || null,
				run: () => onJumpToBlock( entry.clientId ),
			} ) );
		pushGroup( 'blocks', 'Jump to block', jumpItems );
	}

	if ( onInsertBlock && context.canInsert && structuralPolicy.insert !== false ) {
		const eligible = Object.entries( catalog || {} )
			.filter( ( [ name, metadata ] ) => name.startsWith( 'acf/' )
				&& metadata?.registered
				&& metadata.inserter !== false
				&& structuralPolicy.blocks?.[ name ]?.insert !== false
				&& canAddBlock( name, metadata, counts ) )
			.sort( ( a, b ) => ( a[ 1 ].title || a[ 0 ] ).localeCompare( b[ 1 ].title || b[ 0 ] ) );

		const candidates = terms.length
			? eligible.filter( ( [ name, metadata ] ) => matchesAllTerms(
				`insert add ${ metadata.title || '' } ${ name } ${ metadata.group || '' } ${ metadata.description || '' } ${ ( metadata.keywords || [] ).join( ' ' ) }`,
				terms
			) )
			: favorites
				.map( ( name ) => eligible.find( ( [ candidate ] ) => candidate === name ) )
				.filter( Boolean )
				.slice( 0, 4 );

		const insertItems = candidates.map( ( [ name, metadata ] ) => {
			const title = metadata.title || titleFor( { name }, catalog );
			return {
				id: `insert-${ name }`,
				kind: 'insert',
				label: `Insert ${ title }`,
				subtitle: String( metadata.description || '' ).trim(),
				badge: metadata.group || '',
				icon: iconOf( metadata ),
				run: () => onInsertBlock( name ),
			};
		} );
		pushGroup( 'insert', terms.length ? 'Insert block' : 'Quick insert (favorites)', insertItems );
	}

	if ( onOpenPanel && panels.length ) {
		const panelItems = panels
			.filter( ( panel ) => matchesAllTerms( `${ panel.label } ${ panel.id } panel sidebar tab`, terms ) )
			.map( ( panel ) => ( {
				id: `panel-${ panel.id }`,
				kind: 'panel',
				label: panel.label,
				badge: panel.active ? 'Open' : '',
				run: () => onOpenPanel( panel.id ),
			} ) );
		pushGroup( 'panels', 'Sidebar panels', panelItems );
	}

	return { groups, flat };
}
