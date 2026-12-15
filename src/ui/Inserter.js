/**
 * The block picker, anchored to an insertion point.
 *
 * Shows searchable grouped ACF blocks with descriptions on the left, a live
 * preview & detail pane for the highlighted block on the right, and a quick
 * paste card at the top whenever the cross-page block clipboard holds a copy.
 */

import { createElement, useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { canAddBlock } from '../adapters.js';
import { iconOf, titleFor } from './blocks.js';
import { BlockIcon, Dashicon, StarIcon } from './primitives.js';
import { orderedEligible } from './inserter-preferences.js';
import { getCachedPreview, setCachedPreview } from './PreviewDrawer.js';

const el = createElement;
let instances = 0;

/** Debounce automatic example-block preview fetches so fast arrowing stays quiet. */
const EXAMPLE_PREVIEW_DELAY_MS = 250;

/** Split a title around the search term so the match can be marked. */
function highlight( name, term, key ) {
	if ( ! term ) return name;
	const at = name.toLowerCase().indexOf( term );
	if ( at < 0 ) return name;
	return [
		name.slice( 0, at ),
		el( 'span', { key, className: 'herd-inserter__mark' }, name.slice( at, at + term.length ) ),
		name.slice( at + term.length ),
	];
}

/**
 * Pure helper describing how the picker should preview a given block type.
 */
export function inserterPreviewMode( metadata ) {
	if ( ! metadata ) return 'none';
	if ( metadata.previewImage ) return 'image';
	if ( metadata.exampleData && typeof metadata.exampleData === 'object' && Object.keys( metadata.exampleData ).length > 0 ) {
		return 'example';
	}
	return 'ondemand';
}

export function Inserter( {
	catalog,
	counts,
	groupOrder = [],
	favorites = [],
	recent = [],
	structuralPolicy = {},
	postId = 0,
	previewNonce = '',
	previewContext = {},
	clipboardEntry = null,
	clipboardPaste = null,
	onPasteClipboard = null,
	onClearClipboard = null,
	onToggleFavorite,
	onInsert,
	onClose,
} ) {
	const [ query, setQuery ] = useState( '' );
	const [ highlighted, setHighlighted ] = useState( 0 );
	const [ inspectedName, setInspectedName ] = useState( '' );
	const [ previewState, setPreviewState ] = useState( { name: '', status: 'idle', frameUrl: '' } );
	const [ requestedPreviewName, setRequestedPreviewName ] = useState( '' );
	const [ baseId ] = useState( () => `herd-inserter-${ ++instances }` );
	const bodyRef = useRef( null );

	const term = query.trim().toLowerCase();

	/*
	 * `groups` is what gets drawn; `flat` is only the choices arrow keys may land
	 * on, so a block that is already at its single-instance limit can be listed
	 * and explained without ever becoming a dead stop in the keyboard path.
	 */
	const { groups, flat } = useMemo( () => {
		const candidates = Object.entries( catalog )
			/*
			 * ACF blocks only, and this is load-bearing rather than vestigial:
			 * a panel is ACF's own form, fetched over `acf/ajax/fetch-block`.
			 * A core block has no such form, so offering one here would list a
			 * choice that cannot open.
			 */
			.filter( ( [ name, metadata ] ) => name.startsWith( 'acf/' ) && metadata.registered )
			.filter( ( [ name, metadata ] ) => metadata.inserter !== false && structuralPolicy.insert !== false && structuralPolicy.blocks?.[ name ]?.insert !== false );

		const primary = ( name, m ) => `${ m.title } ${ name } ${ m.group } ${ ( m.keywords || [] ).join( ' ' ) }`
			.toLowerCase().includes( term );
		const secondary = ( name, m ) => String( m.description || '' ).toLowerCase().includes( term );

		let matches = candidates.filter( ( [ name, m ] ) => ! term || primary( name, m ) );
		if ( term && ! matches.length ) matches = candidates.filter( ( [ name, m ] ) => secondary( name, m ) );
		matches = matches.sort( ( a, b ) => ( a[ 1 ].title || a[ 0 ] ).localeCompare( b[ 1 ].title || b[ 0 ] ) );

		const seen = matches.map( ( [ , metadata ] ) => metadata.group || '' );
		const labels = [ ...groupOrder, ...seen.filter( ( label ) => ! groupOrder.includes( label ) ) ];

		const nextFlat = [];
		const nextGroups = [];
		if ( ! term ) {
			const preferred = [ [ 'Favorites', orderedEligible( favorites, catalog, counts ) ], [ 'Recent', orderedEligible( recent, catalog, counts ) ] ];
			for ( const [ label, names ] of preferred ) {
				const items = names.map( ( name ) => {
					const metadata = catalog[ name ];
					const index = nextFlat.length;
					nextFlat.push( name );
					return { name, metadata, disabled: false, index };
				} );
				if ( items.length ) nextGroups.push( { label, items, preferred: true } );
			}
		}
		for ( const label of [ ...new Set( labels ) ] ) {
			const items = matches
				.filter( ( [ , metadata ] ) => ( metadata.group || '' ) === label )
				.map( ( [ name, metadata ] ) => {
					const disabled = ! canAddBlock( name, metadata, counts );
					const index = disabled ? -1 : nextFlat.length;
					if ( ! disabled ) nextFlat.push( name );
					return { name, metadata, disabled, index };
				} );
			if ( items.length ) nextGroups.push( { label, items } );
		}
		return { groups: nextGroups, flat: nextFlat };
	}, [ catalog, counts, favorites, recent, groupOrder, structuralPolicy, term ] );

	useEffect( () => setHighlighted( 0 ), [ term ] );

	useEffect( () => {
		if ( flat[ highlighted ] ) {
			setInspectedName( flat[ highlighted ] );
		} else if ( groups[ 0 ]?.items[ 0 ]?.name ) {
			setInspectedName( groups[ 0 ].items[ 0 ].name );
		} else {
			setInspectedName( '' );
		}
	}, [ flat, highlighted, groups ] );

	useEffect( () => {
		bodyRef.current
			?.querySelector( `#${ baseId }-opt-${ highlighted }` )
			?.scrollIntoView( { block: 'nearest' } );
	}, [ highlighted, baseId ] );

	const activeName = inspectedName && catalog[ inspectedName ] ? inspectedName : ( flat[ highlighted ] || groups[ 0 ]?.items[ 0 ]?.name || '' );
	const activeMeta = activeName ? catalog[ activeName ] : null;
	const activeMode = inserterPreviewMode( activeMeta );
	const activeCanAdd = activeName && activeMeta ? canAddBlock( activeName, activeMeta, counts ) : false;

	/* Fetch a cached miniature front-end preview automatically for blocks that
	 * declare `example` data, or on demand when the editor asks to preview one. */
	useEffect( () => {
		if ( ! activeName || ! activeMeta || ! postId || ! previewNonce ) {
			setPreviewState( { name: activeName, status: 'idle', frameUrl: '' } );
			return undefined;
		}
		if ( activeMode === 'image' ) {
			setPreviewState( { name: activeName, status: 'image', frameUrl: '' } );
			return undefined;
		}
		const shouldFetch = activeMode === 'example' || requestedPreviewName === activeName;
		const dataPayload = activeMode === 'example' ? activeMeta.exampleData : {};
		const cacheKey = `inserter-${ activeName }-${ JSON.stringify( dataPayload || {} ) }-${ JSON.stringify( previewContext || {} ) }`;
		const cached = getCachedPreview( cacheKey );
		if ( cached ) {
			setPreviewState( { name: activeName, status: cached.empty && activeMode !== 'example' ? 'empty' : 'ready', frameUrl: cached.frameUrl } );
			return undefined;
		}
		if ( ! shouldFetch ) {
			setPreviewState( { name: activeName, status: 'idle', frameUrl: '' } );
			return undefined;
		}

		let alive = true;
		const controller = new AbortController();
		setPreviewState( { name: activeName, status: 'loading', frameUrl: '' } );

		const run = async () => {
			try {
				const body = new URLSearchParams( {
					action: 'herd_editor_create_preview',
					nonce: previewNonce,
					postId: String( postId ),
					blockName: activeName,
					data: JSON.stringify( dataPayload || {} ),
					context: JSON.stringify( {} ),
				} );
				const response = await fetch( window.ajaxurl, {
					method: 'POST',
					credentials: 'same-origin',
					body,
					signal: controller.signal,
				} );
				const result = await response.json();
				if ( ! alive ) return;
				if ( ! result?.success || ! result?.data?.frameUrl ) {
					throw new Error( result?.data?.message || 'Preview unavailable.' );
				}
				setCachedPreview( cacheKey, {
					frameUrl: result.data.frameUrl,
					empty: Boolean( result.data.empty ),
					description: result.data.description || '',
				} );
				setPreviewState( {
					name: activeName,
					status: result.data.empty && activeMode !== 'example' ? 'empty' : 'ready',
					frameUrl: result.data.frameUrl,
				} );
			} catch ( error ) {
				if ( ! alive || error?.name === 'AbortError' ) return;
				setPreviewState( { name: activeName, status: 'error', frameUrl: '' } );
			}
		};

		const timer = window.setTimeout( run, requestedPreviewName === activeName ? 0 : EXAMPLE_PREVIEW_DELAY_MS );
		return () => {
			alive = false;
			window.clearTimeout( timer );
			controller.abort();
		};
	}, [ activeName, activeMode, postId, previewNonce, requestedPreviewName ] );

	const move = ( delta ) => setHighlighted( ( current ) =>
		Math.max( 0, Math.min( current + delta, flat.length - 1 ) ) );

	const onSearchKeyDown = ( event ) => {
		if ( event.key === 'Escape' ) {
			event.preventDefault();
			onClose();
		} else if ( event.key === 'ArrowDown' ) {
			event.preventDefault();
			move( 1 );
		} else if ( event.key === 'ArrowUp' ) {
			event.preventDefault();
			move( -1 );
		} else if ( event.key === 'Enter' ) {
			event.preventDefault();
			if ( flat[ highlighted ] ) onInsert( flat[ highlighted ] );
		}
	};

	const showClipboard = Boolean( ! term && clipboardEntry && onPasteClipboard );
	const clipboardMeta = clipboardEntry ? catalog[ clipboardEntry.blockName ] : null;
	const canPasteClipboard = Boolean( clipboardPaste?.ok );

	return el( 'div', {
		className: 'herd-inserter',
		role: 'dialog',
		'aria-label': 'Insert a block',
	},
	el( 'div', { className: 'herd-inserter__search' },
		el( 'label', { className: 'screen-reader-text', htmlFor: `${ baseId }-search` }, 'Search blocks' ),
		el( 'input', {
			id: `${ baseId }-search`,
			type: 'search',
			value: query,
			autoFocus: true,
			autoComplete: 'off',
			placeholder: 'Search blocks by name, category, or description',
			role: 'combobox',
			'aria-expanded': true,
			'aria-controls': `${ baseId }-results`,
			'aria-activedescendant': flat.length ? `${ baseId }-opt-${ highlighted }` : undefined,
			onChange: ( event ) => setQuery( event.target.value ),
			onKeyDown: onSearchKeyDown,
		} ) ),

	showClipboard && el( 'div', { className: 'herd-inserter__clipboard' },
		el( 'div', { className: 'herd-inserter__clipboard-info' },
			el( 'span', { className: 'herd-inserter__clipboard-kicker' }, 'From clipboard' ),
			el( 'div', { className: 'herd-inserter__clipboard-row' },
				el( BlockIcon, { icon: iconOf( clipboardMeta ) } ),
				el( 'div', { className: 'herd-inserter__clipboard-text' },
					el( 'span', { className: 'herd-inserter__clipboard-title' }, clipboardEntry.title || titleFor( { name: clipboardEntry.blockName }, catalog ) ),
					clipboardEntry.summary && el( 'span', { className: 'herd-inserter__clipboard-sum' }, clipboardEntry.summary ) ) ) ),
		el( 'div', { className: 'herd-inserter__clipboard-acts' },
			canPasteClipboard
				? el( 'button', {
					type: 'button',
					className: 'herd-inserter__paste-btn',
					onClick: onPasteClipboard,
				}, 'Paste here' )
				: el( 'span', { className: 'herd-badge' }, clipboardPaste?.reason || 'Unavailable' ),
			onClearClipboard && el( 'button', {
				type: 'button',
				className: 'herd-inserter__clear-clip',
				'aria-label': 'Clear copied block',
				title: 'Clear clipboard',
				onClick: onClearClipboard,
			}, el( Dashicon, { icon: 'no-alt' } ) ) ) ),

	el( 'div', { className: 'herd-inserter__layout' },
		el( 'div', {
			className: 'herd-inserter__body',
			id: `${ baseId }-results`,
			role: 'listbox',
			'aria-label': 'Blocks',
			ref: bodyRef,
		},
		groups.length
			? groups.map( ( group ) => el( 'div', {
				key: group.label,
				className: `herd-inserter__group${ group.preferred ? ' is-preferred' : '' }`,
				role: 'group',
				'aria-label': group.label,
			},
			groups.length > 1
				? el( 'div', { className: 'herd-inserter__grouplabel', 'aria-hidden': true }, group.label )
				: null,
			group.items.map( ( { name, metadata, disabled, index } ) => {
				const starred = favorites.includes( name );
				const isSelected = index >= 0 ? index === highlighted : activeName === name;
				const desc = String( metadata.description || '' ).trim();
				return el( 'div', {
					key: `${ group.label }-${ name }`,
					className: `herd-inserter__row${ isSelected ? ' is-selected' : '' }`,
					role: 'presentation',
					onMouseEnter: () => {
						setInspectedName( name );
						if ( ! disabled ) setHighlighted( index );
					},
				},
				el( 'button', {
					id: disabled ? undefined : `${ baseId }-opt-${ index }`,
					type: 'button',
					role: 'option',
					'aria-selected': index === highlighted,
					'aria-disabled': disabled || undefined,
					className: 'herd-inserter__choice',
					disabled,
					onClick: () => onInsert( name ),
				},
				el( 'span', { className: 'herd-inserter__choice-icon' }, el( BlockIcon, { icon: iconOf( metadata ) } ) ),
				el( 'span', { className: 'herd-inserter__choice-text' },
					el( 'span', { className: 'herd-inserter__title' },
						highlight( metadata.title || titleFor( { name } ), term, name ),
						disabled && el( 'span', { className: 'herd-badge' }, 'Already added' ) ),
					desc && el( 'span', { className: 'herd-inserter__desc' }, desc ) ) ),
				onToggleFavorite && el( 'button', {
					type: 'button',
					className: `herd-inserter__favorite${ starred ? ' is-on' : '' }`,
					'aria-pressed': starred,
					'aria-label': starred ? `Remove ${ metadata.title || name } from favorites` : `Add ${ metadata.title || name } to favorites`,
					onClick: () => onToggleFavorite( name ),
				}, el( StarIcon, { filled: starred } ) ) );
			} ) ) )
			: el( 'p', { className: 'herd-empty' },
				query ? `No block matches “${ query }”.` : 'No matching ACF blocks.' ) ),

		activeMeta && el( 'aside', { className: 'herd-inserter__aside', 'aria-label': 'Block preview and details' },
			el( 'div', { className: 'herd-inserter__preview' },
				activeMode === 'image' && el( 'img', {
					className: 'herd-inserter__preview-img',
					src: activeMeta.previewImage,
					alt: `${ activeMeta.title || activeName } preview`,
					loading: 'lazy',
				} ),
				activeMode !== 'image' && previewState.name === activeName && previewState.status === 'ready' && previewState.frameUrl && el( 'div', { className: 'herd-inserter__preview-viewport' },
					el( 'iframe', {
						className: 'herd-inserter__preview-iframe',
						src: previewState.frameUrl,
						title: `${ activeMeta.title || activeName } preview`,
						tabIndex: -1,
					} ) ),
				activeMode !== 'image' && previewState.name === activeName && previewState.status === 'loading' && el( 'div', { className: 'herd-inserter__preview-placeholder' },
					el( 'span', null, 'Loading preview…' ) ),
				activeMode !== 'image' && previewState.name === activeName && previewState.status === 'error' && el( 'div', { className: 'herd-inserter__preview-placeholder' },
					el( 'span', null, 'Preview unavailable.' ) ),
				activeMode !== 'image' && previewState.name === activeName && previewState.status === 'empty' && el( 'div', { className: 'herd-inserter__preview-placeholder' },
					el( 'span', { className: 'herd-inserter__preview-glyph' }, el( BlockIcon, { icon: iconOf( activeMeta ) } ) ),
					el( 'span', { className: 'herd-inserter__preview-note' }, 'Needs content before previewing.' ) ),
				activeMode !== 'image' && ( previewState.name !== activeName || previewState.status === 'idle' ) && el( 'div', { className: 'herd-inserter__preview-placeholder' },
					el( 'span', { className: 'herd-inserter__preview-glyph' }, el( BlockIcon, { icon: iconOf( activeMeta ) } ) ),
					activeMode === 'ondemand' && postId && previewNonce && el( 'button', {
						type: 'button',
						className: 'herd-inserter__preview-btn',
						onClick: () => setRequestedPreviewName( activeName ),
					}, el( Dashicon, { icon: 'visibility' } ), el( 'span', null, 'Load live preview' ) ) ) ),
			el( 'div', { className: 'herd-inserter__details' },
				el( 'div', { className: 'herd-inserter__detail-head' },
					el( 'h4', { className: 'herd-inserter__detail-title' }, activeMeta.title || titleFor( { name: activeName } ) ),
					el( 'div', { className: 'herd-inserter__detail-badges' },
						activeMeta.group && el( 'span', { className: 'herd-badge' }, activeMeta.group ),
						activeMeta.multiple === false && el( 'span', { className: 'herd-badge herd-badge--muted' }, 'Single instance' ) ) ),
				el( 'p', { className: 'herd-inserter__detail-desc' },
					String( activeMeta.description || '' ).trim() || `ACF block (${ activeName }).` ),
				Array.isArray( activeMeta.keywords ) && activeMeta.keywords.length > 0 && el( 'div', { className: 'herd-inserter__tags' },
					activeMeta.keywords.slice( 0, 4 ).map( ( keyword ) => el( 'span', { key: keyword, className: 'herd-inserter__tag' }, keyword ) ) ) ),
			el( 'div', { className: 'herd-inserter__aside-foot' },
				el( 'button', {
					type: 'button',
					className: 'herd-btn herd-btn--accent herd-inserter__insert-btn',
					disabled: ! activeCanAdd,
					onClick: () => onInsert( activeName ),
				}, activeCanAdd ? `Insert ${ activeMeta.title || titleFor( { name: activeName } ) }` : 'Already on this page' ) ) ) ) );
}
