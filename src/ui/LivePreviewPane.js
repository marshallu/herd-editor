/**
 * Full-page live split-screen preview pane and resizable split divider.
 *
 * Feeds the exact serialized Gutenberg document (`controller.serialize()`) and
 * current unsaved title into a user-bound front-end preview token, then loads
 * updates into a hidden staging iframe before swapping it forward so edits
 * never flash white or lose scroll position.
 */

import { createElement, Fragment, useEffect, useRef, useState } from '@wordpress/element';
import { Dashicon } from './primitives.js';

const el = createElement;

export const DEFAULT_SPLIT_PERCENT = 44;
export const MIN_SPLIT_PERCENT = 28;
export const MAX_SPLIT_PERCENT = 64;
export const PREVIEW_DEBOUNCE_MS = 400;
export const SPLIT_STORAGE_KEY = 'herd-editor-split-width';

export const VIEWPORT_PRESETS = [
	{ id: 'desktop', label: 'Desktop', icon: 'desktop' },
	{ id: 'tablet', label: 'Tablet (768px)', icon: 'tablet' },
	{ id: 'mobile', label: 'Mobile (390px)', icon: 'smartphone' },
];

export function clampSplitPercent( value ) {
	const numeric = Number( value );
	if ( ! Number.isFinite( numeric ) ) return DEFAULT_SPLIT_PERCENT;
	return Math.round( Math.max( MIN_SPLIT_PERCENT, Math.min( MAX_SPLIT_PERCENT, numeric ) ) * 10 ) / 10;
}

export function readSavedSplitPercent( storage = null ) {
	try {
		const target = storage || ( typeof window !== 'undefined' ? window.localStorage : null );
		if ( ! target ) return DEFAULT_SPLIT_PERCENT;
		const raw = target.getItem( SPLIT_STORAGE_KEY );
		if ( raw === null || raw === '' ) return DEFAULT_SPLIT_PERCENT;
		return clampSplitPercent( Number( raw ) );
	} catch {
		return DEFAULT_SPLIT_PERCENT;
	}
}

export function saveSplitPercent( value, storage = null ) {
	const clamped = clampSplitPercent( value );
	try {
		const target = storage || ( typeof window !== 'undefined' ? window.localStorage : null );
		target?.setItem( SPLIT_STORAGE_KEY, String( clamped ) );
	} catch {
		// Ignore private-browsing storage denials.
	}
	return clamped;
}

/**
 * Top-level named block client IDs in document order, matching WordPress
 * `do_blocks()` top-level block iteration so preview markers align 1:1.
 */
export function topLevelClientIds( blocks ) {
	if ( ! Array.isArray( blocks ) ) return [];
	return blocks
		.filter( ( block ) => block && block.name !== null && block.clientId )
		.map( ( block ) => String( block.clientId ) );
}

/**
 * Parse and validate same-origin `postMessage` events coming from the preview
 * bridge script. Ignores cross-origin or malformed payloads.
 */
export function parsePreviewMessage( event, expectedOrigin ) {
	if ( ! event || ! event.data || typeof event.data !== 'object' ) return null;
	if ( expectedOrigin && event.origin !== expectedOrigin ) return null;
	const { type } = event.data;
	if ( type === 'herd-preview:ready' ) {
		return { type };
	}
	if ( type === 'herd-preview:select' ) {
		const clientId = typeof event.data.clientId === 'string' ? event.data.clientId.trim() : '';
		return clientId ? { type, clientId } : null;
	}
	if ( type === 'herd-preview:scroll' ) {
		const scrollY = Number( event.data.scrollY );
		return Number.isFinite( scrollY ) && scrollY >= 0 ? { type, scrollY } : null;
	}
	return null;
}

/**
 * How long to wait before sending a preview request: at once for the first
 * load and for a Refresh the pane has not handled yet, debounced otherwise.
 */
export function previewRequestDelay( hasLoaded, refreshTick, handledRefreshTick ) {
	return ! hasLoaded || refreshTick !== handledRefreshTick ? 0 : PREVIEW_DEBOUNCE_MS;
}

/*
 * `seq` orders requests that share one token. The browser abandons a superseded
 * request but the server still finishes it, so the server keeps only the
 * highest `seq` it has seen rather than whichever write lands last.
 */
export function buildPagePreviewParams( { postId, nonce, content, title, clientIds, token = '', seq = 0 } ) {
	const params = new URLSearchParams( {
		action: 'herd_editor_create_page_preview',
		nonce: nonce || '',
		postId: String( postId || 0 ),
		content: String( content ?? '' ),
		title: String( title ?? '' ),
		clientIds: JSON.stringify( Array.isArray( clientIds ) ? clientIds : [] ),
		seq: String( seq ),
	} );
	if ( token ) {
		params.set( 'token', token );
	}
	return params;
}

export function LivePreviewPane( {
	postId,
	nonce,
	content,
	title,
	clientIds,
	activeBlockId,
	hiddenCount = 0,
	splitPercent,
	onSplitChange,
	onSelectBlock,
} ) {
	const [ viewport, setViewport ] = useState( 'desktop' );
	const [ followActive, setFollowActive ] = useState( true );
	const [ status, setStatus ] = useState( 'loading' );
	const [ errorMessage, setErrorMessage ] = useState( '' );
	const [ slots, setSlots ] = useState( [ '', '' ] );
	const [ activeSlot, setActiveSlot ] = useState( null );
	const [ pendingSlot, setPendingSlot ] = useState( null );
	const [ latestUrl, setLatestUrl ] = useState( '' );
	const [ isDragging, setIsDragging ] = useState( false );
	const [ refreshTick, setRefreshTick ] = useState( 0 );

	const iframeRefs = useRef( [ null, null ] );
	const tokenRef = useRef( '' );
	const activeSlotRef = useRef( null );
	const pendingSlotRef = useRef( null );
	const lastScrollY = useRef( 0 );
	const activeBlockRef = useRef( activeBlockId );
	const hasLoadedOnce = useRef( false );
	const requestSeq = useRef( 0 );
	const handledRefreshTick = useRef( 0 );

	activeSlotRef.current = activeSlot;
	pendingSlotRef.current = pendingSlot;
	activeBlockRef.current = activeBlockId;

	const clientIdsKey = JSON.stringify( clientIds );

	const postToFrame = ( slotIndex, payload ) => {
		if ( slotIndex === null || slotIndex === undefined ) return;
		const frame = iframeRefs.current[ slotIndex ];
		if ( ! frame?.contentWindow ) return;
		try {
			frame.contentWindow.postMessage( payload, window.location.origin );
		} catch {
			// Ignore cross-window timing errors while an iframe navigates.
		}
	};

	useEffect( () => {
		const seq = ++requestSeq.current;
		const controller = new AbortController();
		const delay = previewRequestDelay( hasLoadedOnce.current, refreshTick, handledRefreshTick.current );
		handledRefreshTick.current = refreshTick;

		if ( hasLoadedOnce.current ) {
			setStatus( 'updating' );
		} else {
			setStatus( 'loading' );
		}
		setErrorMessage( '' );

		const run = async () => {
			try {
				const body = buildPagePreviewParams( {
					postId,
					nonce,
					content,
					title,
					clientIds,
					token: tokenRef.current,
					seq,
				} );
				const response = await fetch( window.ajaxurl, {
					method: 'POST',
					credentials: 'same-origin',
					body,
					signal: controller.signal,
				} );
				const result = await response.json();
				if ( seq !== requestSeq.current ) return;
				if ( ! result?.success || ! result?.data?.frameUrl ) {
					throw new Error( result?.data?.message || 'Live preview could not be rendered.' );
				}
				if ( result.data.token ) {
					tokenRef.current = String( result.data.token );
				}
				const nextUrl = String( result.data.frameUrl );
				const targetSlot = activeSlotRef.current === 0 ? 1 : 0;
				setLatestUrl( nextUrl );
				setPendingSlot( targetSlot );
				setSlots( ( current ) => {
					const next = [ ...current ];
					next[ targetSlot ] = nextUrl;
					return next;
				} );
			} catch ( error ) {
				if ( error?.name === 'AbortError' || seq !== requestSeq.current ) return;
				setErrorMessage( error?.message || 'Live preview could not be loaded.' );
				setStatus( 'error' );
			}
		};

		const timer = window.setTimeout( run, delay );
		return () => {
			window.clearTimeout( timer );
			controller.abort();
		};
	}, [ postId, nonce, content, title, clientIdsKey, refreshTick ] );

	useEffect( () => {
		const onMessage = ( event ) => {
			const parsed = parsePreviewMessage( event, window.location.origin );
			if ( ! parsed ) return;
			const activeWindow = activeSlotRef.current !== null ? iframeRefs.current[ activeSlotRef.current ]?.contentWindow : null;
			const pendingWindow = pendingSlotRef.current !== null ? iframeRefs.current[ pendingSlotRef.current ]?.contentWindow : null;
			if ( event.source !== activeWindow && event.source !== pendingWindow ) return;

			if ( parsed.type === 'herd-preview:select' ) {
				onSelectBlock?.( parsed.clientId );
			} else if ( parsed.type === 'herd-preview:scroll' && event.source === activeWindow ) {
				lastScrollY.current = parsed.scrollY;
			}
		};
		window.addEventListener( 'message', onMessage );
		return () => window.removeEventListener( 'message', onMessage );
	}, [ onSelectBlock ] );

	useEffect( () => {
		if ( activeSlot === null || ! activeBlockId ) return;
		postToFrame( activeSlot, {
			type: 'herd-preview:highlight',
			clientId: activeBlockId,
			scroll: followActive,
			instant: false,
		} );
	}, [ activeBlockId, followActive, activeSlot ] );

	const onFrameLoad = ( slotIndex ) => {
		if ( slotIndex !== pendingSlotRef.current ) return;
		const frame = iframeRefs.current[ slotIndex ];
		const restoreY = lastScrollY.current;
		if ( restoreY > 0 ) {
			try {
				frame?.contentWindow?.scrollTo( 0, restoreY );
			} catch {
				// Ignore if frame is not script-accessible.
			}
			postToFrame( slotIndex, { type: 'herd-preview:scroll-restore', scrollY: restoreY } );
		}
		if ( activeBlockRef.current ) {
			postToFrame( slotIndex, {
				type: 'herd-preview:highlight',
				clientId: activeBlockRef.current,
				scroll: ! hasLoadedOnce.current && followActive,
				instant: true,
			} );
		}
		hasLoadedOnce.current = true;
		setActiveSlot( slotIndex );
		setPendingSlot( null );
		setStatus( 'ready' );
	};

	const onDividerPointerDown = ( event ) => {
		const cols = document.querySelector( '.herd-cols' );
		if ( ! cols ) return;
		event.preventDefault();
		const target = event.currentTarget;
		target.setPointerCapture?.( event.pointerId );
		setIsDragging( true );
		const rect = cols.getBoundingClientRect();

		const onMove = ( moveEvent ) => {
			if ( rect.width <= 0 ) return;
			const nextPct = clampSplitPercent( ( ( moveEvent.clientX - rect.left ) / rect.width ) * 100 );
			onSplitChange( nextPct );
		};
		const onUp = () => {
			setIsDragging( false );
			target.removeEventListener( 'pointermove', onMove );
			target.removeEventListener( 'pointerup', onUp );
			target.removeEventListener( 'pointercancel', onUp );
		};
		target.addEventListener( 'pointermove', onMove );
		target.addEventListener( 'pointerup', onUp );
		target.addEventListener( 'pointercancel', onUp );
	};

	const onDividerKeyDown = ( event ) => {
		if ( event.key === 'ArrowLeft' ) {
			event.preventDefault();
			onSplitChange( clampSplitPercent( splitPercent - 3 ) );
		} else if ( event.key === 'ArrowRight' ) {
			event.preventDefault();
			onSplitChange( clampSplitPercent( splitPercent + 3 ) );
		} else if ( event.key === 'Home' ) {
			event.preventDefault();
			onSplitChange( DEFAULT_SPLIT_PERCENT );
		}
	};

	const statusLabel = status === 'loading'
		? 'Loading preview…'
		: ( status === 'updating'
			? 'Updating…'
			: ( status === 'error' ? 'Preview error' : 'Live' ) );

	return el( Fragment, null,
		el( 'div', {
			className: `herd-split-divider${ isDragging ? ' is-dragging' : '' }`,
			role: 'separator',
			'aria-orientation': 'vertical',
			'aria-label': 'Resize editor and live preview panes',
			'aria-valuemin': MIN_SPLIT_PERCENT,
			'aria-valuemax': MAX_SPLIT_PERCENT,
			'aria-valuenow': Math.round( splitPercent ),
			title: 'Drag to resize (double-click to reset)',
			tabIndex: 0,
			onPointerDown: onDividerPointerDown,
			onKeyDown: onDividerKeyDown,
			onDoubleClick: () => onSplitChange( DEFAULT_SPLIT_PERCENT ),
		} ),
		el( 'section', {
			className: `herd-live-preview${ isDragging ? ' is-dragging' : '' }`,
			'aria-label': 'Live page preview',
		},
		el( 'header', { className: 'herd-live-preview__bar' },
			el( 'span', { className: `herd-live-preview__status is-${ status }`, role: 'status', 'aria-live': 'polite' },
				el( 'span', { className: 'herd-live-preview__dot', 'aria-hidden': true } ),
				statusLabel ),
			el( 'div', { className: 'herd-live-preview__controls' },
				el( 'div', { className: 'herd-live-preview__viewports', role: 'group', 'aria-label': 'Preview viewport' },
					VIEWPORT_PRESETS.map( ( preset ) => el( 'button', {
						key: preset.id,
						type: 'button',
						className: `herd-live-preview__vp${ viewport === preset.id ? ' is-active' : '' }`,
						'aria-pressed': viewport === preset.id,
						'aria-label': preset.label,
						title: preset.label,
						onClick: () => setViewport( preset.id ),
					}, el( Dashicon, { icon: preset.icon } ) ) ) ),
				el( 'button', {
					type: 'button',
					className: `herd-live-preview__tool${ followActive ? ' is-active' : '' }`,
					'aria-pressed': followActive,
					title: followActive ? 'Auto-scroll to active block: on' : 'Auto-scroll to active block: off',
					onClick: () => setFollowActive( ( value ) => ! value ),
				}, el( Dashicon, { icon: 'location' } ), el( 'span', { className: 'herd-live-preview__tool-label' }, 'Follow' ) ),
				el( 'button', {
					type: 'button',
					className: 'herd-live-preview__tool',
					'aria-label': 'Refresh live preview',
					title: 'Refresh preview',
					onClick: () => setRefreshTick( ( count ) => count + 1 ),
				}, el( Dashicon, { icon: 'update' } ) ),
				latestUrl && el( 'a', {
					className: 'herd-live-preview__tool',
					href: latestUrl,
					target: '_blank',
					rel: 'noopener noreferrer',
					'aria-label': 'Open live preview in a new tab',
					title: 'Open in new tab',
				}, el( Dashicon, { icon: 'external' } ) ) ) ),
		el( 'div', { className: 'herd-live-preview__stage' },
			el( 'div', { className: `herd-live-preview__frame is-${ viewport }` },
				[ 0, 1 ].map( ( slotIndex ) => {
					const src = slots[ slotIndex ];
					const isActive = activeSlot === slotIndex;
					if ( ! src ) return null;
					return el( 'iframe', {
						key: slotIndex,
						ref: ( node ) => { iframeRefs.current[ slotIndex ] = node; },
						className: `herd-live-preview__iframe${ isActive ? ' is-active' : ' is-staging' }`,
						title: 'Live page preview',
						src,
						loading: 'eager',
						'aria-hidden': ! isActive,
						tabIndex: isActive ? 0 : -1,
						onLoad: () => onFrameLoad( slotIndex ),
					} );
				} ),
				activeSlot === null && status === 'loading' && el( 'div', { className: 'herd-live-preview__empty' }, 'Loading live preview…' ),
				status === 'error' && el( 'div', { className: 'herd-live-preview__error', role: 'alert' },
					el( 'span', null, errorMessage || 'Live preview could not be loaded.' ),
					el( 'button', {
						type: 'button',
						className: 'button button-small',
						onClick: () => setRefreshTick( ( count ) => count + 1 ),
					}, 'Try again' ) ) ) ),
		el( 'footer', { className: 'herd-live-preview__foot' },
			el( 'span', null, 'Click any section to jump to its block' ),
			el( 'span', null, hiddenCount > 0 ? `${ hiddenCount } hidden ${ hiddenCount === 1 ? 'block' : 'blocks' }` : 'All blocks visible' ) ) ) );
}
