import test from 'node:test';
import assert from 'node:assert/strict';
import { availableCommands, classifyEditorShortcut, createCommandRegistry } from '../src/ui/commands.js';

test( 'command registry only offers selected-block commands permitted by context', () => {
	const commands = createCommandRegistry( {} );
	const labels = availableCommands( commands, { canInsert: true, canPaste: true, validationCount: 0, selected: { canDuplicate: true, canCopy: true, canDelete: false, canMove: true, canPreview: false, canVisibility: true } } ).map( ( command ) => command.id );
	assert.ok( labels.includes( 'duplicate' ) && labels.includes( 'copy' ) && labels.includes( 'paste' ) && labels.includes( 'move' ) && labels.includes( 'toggle-visibility' ) );
	assert.ok( labels.includes( 'toggle-outline' ) );
	assert.ok( !labels.includes( 'delete' ) && !labels.includes( 'preview' ) );

	const withoutClipboard = availableCommands( commands, { canInsert: true, canPaste: false, validationCount: 0, selected: { canCopy: false } } ).map( ( command ) => command.id );
	assert.ok( ! withoutClipboard.includes( 'paste' ) && ! withoutClipboard.includes( 'copy' ) );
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
