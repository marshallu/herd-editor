/**
 * Cross-page block clipboard for Herd Editor.
 *
 * Stores standard serialized Gutenberg block markup in `localStorage` so an
 * editor can copy a block on one page and paste it on another (including across
 * open browser tabs), and mirrors the exact same Gutenberg markup to the system
 * clipboard so it can also be pasted straight into Gutenberg.
 */

import { blockMutationPolicy, canAddBlock } from './adapters.js';
import { cloneBlock, parseDocument, serializeDocument } from './document.js';
import { duplicateWithProfile } from './duplication.js';

export const CLIPBOARD_STORAGE_KEY = 'herd-editor-clipboard';
export const CLIPBOARD_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Prepare a Gutenberg-compatible clipboard payload for a single block.
 * Returns null if the block cannot be safely copied (for example, blocked by
 * duplication policy or unnamed freeform markup).
 */
export function buildClipboardEntry(
	block,
	{ title = '', summary = '', postId = 0, profiles = {}, now = Date.now } = {}
) {
	if ( ! block || ! block.name ) return null;
	const copy = duplicateWithProfile( block, profiles );
	if ( ! copy ) return null;
	const markup = serializeDocument( [ copy ] );
	if ( ! markup.trim() ) return null;

	return {
		version: 1,
		blockName: copy.name,
		title: String( title || copy.name ),
		summary: String( summary || '' ),
		markup,
		sourcePostId: Number( postId ) || 0,
		copiedAt: typeof now === 'function' ? now() : Date.now(),
	};
}

/**
 * Read the current clipboard entry from storage, dropping malformed or expired
 * entries.
 */
export function readClipboardEntry( storage = null, now = Date.now ) {
	try {
		const target = storage || ( typeof window !== 'undefined' ? window.localStorage : null );
		if ( ! target ) return null;
		const raw = target.getItem( CLIPBOARD_STORAGE_KEY );
		if ( ! raw ) return null;
		const parsed = JSON.parse( raw );
		if ( ! parsed || parsed.version !== 1 || typeof parsed.markup !== 'string' || typeof parsed.blockName !== 'string' || ! parsed.blockName ) {
			return null;
		}
		const current = typeof now === 'function' ? now() : Date.now();
		if ( parsed.copiedAt && current - Number( parsed.copiedAt ) > CLIPBOARD_TTL_MS ) {
			target.removeItem?.( CLIPBOARD_STORAGE_KEY );
			return null;
		}
		return parsed;
	} catch {
		return null;
	}
}

export function writeClipboardEntry( entry, storage = null, systemClipboard = null ) {
	if ( ! entry ) return false;
	try {
		const target = storage || ( typeof window !== 'undefined' ? window.localStorage : null );
		target?.setItem( CLIPBOARD_STORAGE_KEY, JSON.stringify( entry ) );
	} catch {
		return false;
	}
	try {
		const clip = systemClipboard || ( typeof navigator !== 'undefined' ? navigator.clipboard : null );
		clip?.writeText?.( entry.markup )?.catch?.( () => {} );
	} catch {
		// System clipboard access is optional; localStorage still carries the copy.
	}
	return true;
}

export function clearClipboardEntry( storage = null ) {
	try {
		const target = storage || ( typeof window !== 'undefined' ? window.localStorage : null );
		target?.removeItem?.( CLIPBOARD_STORAGE_KEY );
	} catch {
		// Ignore private browsing denials.
	}
}

/**
 * Validate whether a clipboard entry can be pasted into the current document
 * and return a freshly cloned block ready for `controller.insertBlock()`.
 */
export function evaluateClipboardPaste(
	entry,
	{ catalog = {}, counts = {}, structuralPolicy = {}, templateLock = null } = {}
) {
	if ( ! entry || typeof entry.markup !== 'string' || ! entry.blockName ) {
		return { ok: false, reason: 'Clipboard is empty.' };
	}
	if ( ! blockMutationPolicy( null, templateLock ).insert || structuralPolicy.insert === false ) {
		return { ok: false, reason: 'Inserting blocks is locked on this page.' };
	}
	const name = entry.blockName;
	if ( structuralPolicy.blocks?.[ name ]?.insert === false ) {
		return { ok: false, reason: 'Not allowed on this page.' };
	}
	const metadata = catalog[ name ];
	if ( ! metadata || ! metadata.registered ) {
		return { ok: false, reason: 'Block is not registered here.' };
	}
	if ( metadata.allowed === false ) {
		return { ok: false, reason: 'Not allowed on this post type.' };
	}
	if ( ! canAddBlock( name, metadata, counts ) ) {
		return { ok: false, reason: 'Already added' };
	}

	const parsed = parseDocument( entry.markup ).find( ( node ) => node.name === name );
	if ( ! parsed ) {
		return { ok: false, reason: 'Copied block markup could not be read.' };
	}

	return { ok: true, block: cloneBlock( parsed ) };
}
