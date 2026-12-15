/** A small declarative command registry. Consumers (rows, shortcuts and palette)
 * ask the same availability predicate, so a disabled row action cannot be
 * reached through a keyboard shortcut. */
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
