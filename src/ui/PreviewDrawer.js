import { createElement, useEffect, useRef, useState } from '@wordpress/element';
import { Dashicon } from './primitives.js';

const el = createElement;
const previewCache = new Map();
/** Server preview transients expire after 10 minutes; expire client cache earlier to avoid 403s. */
export const PREVIEW_CACHE_TTL_MS = 8 * 60 * 1000;

export function previewCacheKey( preview ) {
	return `${ preview.key }-${ JSON.stringify( preview.context || {} ) }`;
}

export function getCachedPreview( key, now = Date.now() ) {
	const entry = previewCache.get( key );
	if ( ! entry ) return null;
	if ( entry.expiresAt <= now ) {
		previewCache.delete( key );
		return null;
	}
	return entry;
}

export function setCachedPreview( key, { frameUrl, empty = false, description = '' }, now = Date.now() ) {
	previewCache.set( key, { frameUrl, empty: Boolean( empty ), description: String( description || '' ), expiresAt: now + PREVIEW_CACHE_TTL_MS } );
}

export function clearPreviewCache() {
	previewCache.clear();
}

/**
 * A rendered look at one block, in an isolated same-origin iframe: preview markup
 * is the theme's own front-end output and must not inherit editor CSS.
 *
 * It is a modal rather than a drawer parked at the right edge, because that edge
 * already belongs to the rail: a fixed panel there lands on top of the settings
 * you may be previewing the effect of, and the rail -- which is sticky, and so
 * its own stacking context -- was drawing over the panel regardless. App portals
 * this to <body>, which is what the move dialog does and why that one is clear
 * of the rail.
 */
export function PreviewDrawer( { preview, nonce, onClose, onEdit, onStep } ) {
	const [ frameUrl, setFrameUrl ] = useState( '' );
	const [ description, setDescription ] = useState( '' );
	const [ state, setState ] = useState( 'loading' );
	/* Bumped by Try again, so a retry re-runs the request rather than re-pointing the iframe. */
	const [ attempt, setAttempt ] = useState( 0 );
	const [ viewport, setViewport ] = useState( 'desktop' );
	const closeRef = useRef( null );
	const originRef = useRef( preview.origin );
	const cacheKey = previewCacheKey( preview );
	const hasSteps = typeof onStep === 'function' && Number( preview.total ) > 1;
	const index = Number.isInteger( preview.index ) ? preview.index : 0;
	const total = Number.isInteger( preview.total ) ? preview.total : 1;

	useEffect( () => {
		let alive = true;
		const cached = attempt === 0 ? getCachedPreview( cacheKey ) : null;
		if ( cached ) {
			setFrameUrl( cached.frameUrl );
			setDescription( cached.description || '' );
			setState( cached.empty ? 'empty' : 'ready' );
			return () => { alive = false; };
		}
		const load = async () => {
			setState( 'loading' ); setFrameUrl( '' );
			try {
				const body = new URLSearchParams( {
					action: 'herd_editor_create_preview',
					nonce: nonce || '',
					postId: String( preview.postId ),
					blockName: preview.block.name,
					data: JSON.stringify( preview.block.attributes?.data || {} ),
					context: JSON.stringify( preview.blockContext || {} ),
				} );
				const result = await fetch( window.ajaxurl, { method: 'POST', credentials: 'same-origin', body } ).then( ( response ) => response.json() );
				if ( !result?.success ) throw new Error( result?.data?.message || 'Preview unavailable.' );
				if ( alive ) {
					const desc = String( result.data.description || '' );
					setCachedPreview( cacheKey, { frameUrl: result.data.frameUrl, empty: Boolean( result.data.empty ), description: desc } );
					setFrameUrl( result.data.frameUrl );
					setDescription( desc );
					setState( result.data.empty ? 'empty' : 'ready' );
				}
			} catch ( error ) { if ( alive ) setState( 'error' ); }
		};
		const timer = window.setTimeout( load, 250 );
		return () => { alive = false; window.clearTimeout( timer ); };
	}, [ cacheKey, nonce, attempt ] );

	useEffect( () => {
		closeRef.current?.focus();
		return () => originRef.current?.focus?.();
	}, [] );

	const onKeyDown = ( event ) => {
		if ( event.key === 'Escape' ) {
			event.preventDefault();
			onClose();
			return;
		}
		if ( ! hasSteps || event.target?.tagName === 'SELECT' ) return;
		if ( event.key === 'ArrowUp' && index > 0 ) {
			event.preventDefault();
			onStep( -1 );
		} else if ( event.key === 'ArrowDown' && index < total - 1 ) {
			event.preventDefault();
			onStep( 1 );
		}
	};

	return el( 'div', {
		className: 'herd-modal',
		role: 'dialog',
		'aria-modal': true,
		'aria-label': `Preview ${ preview.title }`,
		onKeyDown,
		onMouseDown: ( event ) => {
			if ( event.target === event.currentTarget ) onClose();
		},
	},
	el( 'div', { className: 'herd-preview-dialog' },
		el( 'header', { className: 'herd-preview-dialog__header' },
			el( 'div', { className: 'herd-preview-dialog__heading' },
				el( 'h2', null, preview.title ),
				description && el( 'p', { className: 'herd-preview-dialog__desc' }, description ) ),
			el( 'div', { className: 'herd-preview-dialog__controls' },
				el( 'label', { className: 'screen-reader-text', htmlFor: 'herd-preview-viewport' }, 'Preview viewport' ),
				el( 'select', { id: 'herd-preview-viewport', value: viewport, onChange: ( event ) => setViewport( event.target.value ) }, el( 'option', { value: 'desktop' }, 'Desktop' ), el( 'option', { value: 'tablet' }, 'Tablet' ), el( 'option', { value: 'mobile' }, 'Mobile' ) ),
				el( 'button', { ref: closeRef, type: 'button', className: 'herd-preview-dialog__close', onClick: onClose, 'aria-label': 'Close preview' }, el( Dashicon, { icon: 'no-alt' } ) ) ) ),
		el( 'div', { className: 'herd-preview-dialog__stage' },
			state === 'loading' && el( 'p', { className: 'herd-preview-dialog__note' }, 'Loading preview…' ),
			state === 'empty' && el( 'p', { className: 'herd-preview-dialog__note' }, 'This block has no preview data yet.' ),
			state === 'error' && el( 'p', { className: 'herd-preview-dialog__note' }, 'Preview could not be loaded. ',
				el( 'button', { type: 'button', className: 'button-link', onClick: () => setAttempt( ( count ) => count + 1 ) }, 'Try again' ) ),
			state === 'ready' && frameUrl && el( 'iframe', { className: `is-${ viewport }`, title: `${ preview.title } preview`, src: frameUrl, loading: 'eager' } ) ),
		el( 'footer', { className: 'herd-preview-dialog__footer' },
			hasSteps
				? el( 'div', { className: 'herd-preview-dialog__stepper' },
					el( 'button', { type: 'button', className: 'button', disabled: index <= 0, onClick: () => onStep( -1 ), 'aria-label': 'Previous block' }, 'Previous' ),
					el( 'span', { className: 'herd-preview-dialog__pos' }, `${ index + 1 } of ${ total }` ),
					el( 'button', { type: 'button', className: 'button', disabled: index >= total - 1, onClick: () => onStep( 1 ), 'aria-label': 'Next block' }, 'Next' ) )
				: el( 'span' ),
			el( 'button', { type: 'button', className: 'button button-primary', onClick: onEdit }, 'Edit fields' ) ) ) );
}
