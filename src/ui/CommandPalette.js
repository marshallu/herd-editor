import { createElement, useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { buildPaletteGroups } from './commands.js';
import { BlockIcon, Dashicon } from './primitives.js';

const el = createElement;

export function CommandPalette( {
	commands,
	context,
	blocks = [],
	catalog = {},
	counts = {},
	favorites = [],
	structuralPolicy = {},
	panels = [],
	onJumpToBlock = null,
	onInsertBlock = null,
	onOpenPanel = null,
	onClose,
} ) {
	const [ query, setQuery ] = useState( '' );
	const [ selected, setSelected ] = useState( 0 );
	const input = useRef( null );
	const listRef = useRef( null );
	const originRef = useRef( typeof document !== 'undefined' ? document.activeElement : null );

	const { groups, flat } = useMemo( () => buildPaletteGroups( {
		commands,
		context,
		blocks,
		catalog,
		counts,
		favorites,
		structuralPolicy,
		panels,
		query,
		onJumpToBlock,
		onInsertBlock,
		onOpenPanel,
	} ), [ commands, context, blocks, catalog, counts, favorites, structuralPolicy, panels, query, onJumpToBlock, onInsertBlock, onOpenPanel ] );

	useEffect( () => { input.current?.focus(); }, [] );
	useEffect( () => { setSelected( 0 ); }, [ query ] );
	useEffect( () => {
		if ( selected >= flat.length && flat.length > 0 ) {
			setSelected( flat.length - 1 );
		}
	}, [ flat.length, selected ] );
	useEffect( () => {
		const active = flat[ selected ];
		if ( ! active ) return;
		listRef.current?.querySelector( `#herd-command-${ CSS.escape ? CSS.escape( active.id ) : active.id }` )
			?.scrollIntoView( { block: 'nearest' } );
	}, [ selected, flat ] );

	const closeAndRestore = () => {
		const origin = originRef.current;
		onClose();
		if ( origin && typeof origin.focus === 'function' && origin.isConnected ) {
			window.requestAnimationFrame( () => origin.focus() );
		}
	};

	const run = ( item ) => {
		onClose();
		item?.run?.();
	};

	const activeItem = flat[ selected ];

	return el( 'div', {
		className: 'herd-modal',
		role: 'dialog',
		'aria-modal': true,
		'aria-label': 'Command palette',
		onMouseDown: ( event ) => event.target === event.currentTarget && closeAndRestore(),
		onKeyDown: ( event ) => {
			if ( event.key === 'Escape' ) {
				event.preventDefault();
				closeAndRestore();
			} else if ( event.key === 'ArrowDown' ) {
				event.preventDefault();
				setSelected( ( index ) => Math.min( index + 1, Math.max( 0, flat.length - 1 ) ) );
			} else if ( event.key === 'ArrowUp' ) {
				event.preventDefault();
				setSelected( ( index ) => Math.max( index - 1, 0 ) );
			} else if ( event.key === 'Tab' ) {
				event.preventDefault();
				if ( flat.length ) {
					setSelected( ( index ) => ( event.shiftKey
						? ( index - 1 + flat.length ) % flat.length
						: ( index + 1 ) % flat.length ) );
				}
			} else if ( event.key === 'Enter' && activeItem ) {
				event.preventDefault();
				run( activeItem );
			}
		},
	},
	el( 'div', { className: 'herd-command-palette' },
		el( 'div', { className: 'herd-command-palette__head' },
			el( Dashicon, { icon: 'search', className: 'herd-command-palette__search-icon' } ),
			el( 'label', { className: 'screen-reader-text', htmlFor: 'herd-command-search' }, 'Search commands, blocks, and panels' ),
			el( 'input', {
				ref: input,
				id: 'herd-command-search',
				type: 'search',
				value: query,
				autoComplete: 'off',
				placeholder: 'Run a command, jump to a block, or insert a block…',
				onChange: ( event ) => setQuery( event.target.value ),
				role: 'combobox',
				'aria-expanded': true,
				'aria-controls': 'herd-command-results',
				'aria-activedescendant': activeItem ? `herd-command-${ activeItem.id }` : undefined,
			} ) ),
		el( 'div', {
			ref: listRef,
			id: 'herd-command-results',
			className: 'herd-command-palette__results',
			role: 'listbox',
			'aria-label': 'Command palette results',
		},
		groups.length
			? groups.map( ( group ) => el( 'div', {
				key: group.id,
				className: 'herd-command-palette__group',
				role: 'group',
				'aria-label': group.label,
			},
			el( 'div', { className: 'herd-command-palette__grouplabel', 'aria-hidden': true }, group.label ),
			group.items.map( ( item ) => {
				const isSelected = item.index === selected;
				return el( 'button', {
					key: item.id,
					id: `herd-command-${ item.id }`,
					type: 'button',
					role: 'option',
					'aria-selected': isSelected,
					className: `herd-command-palette__item${ isSelected ? ' is-selected' : '' }`,
					tabIndex: -1,
					onMouseEnter: () => setSelected( item.index ),
					onClick: () => run( item ),
				},
				el( 'span', { className: 'herd-command-palette__item-main' },
					item.icon && el( 'span', { className: 'herd-command-palette__item-icon' }, el( BlockIcon, { icon: item.icon } ) ),
					el( 'span', { className: 'herd-command-palette__item-text' },
						el( 'span', { className: 'herd-command-palette__item-title' },
							el( 'span', { className: 'herd-command-palette__item-label' }, item.label ),
							item.hidden && el( 'span', { className: 'herd-badge herd-badge--muted' }, 'Hidden' ),
							item.anchor && el( 'span', { className: 'herd-badge herd-badge--anchor' }, `#${ item.anchor }` ),
							item.badge && el( 'span', { className: 'herd-badge' }, item.badge ),
							item.warning && el( 'span', { className: 'herd-badge herd-badge--danger' }, item.warning ) ),
						item.subtitle && el( 'span', { className: 'herd-command-palette__item-sub' }, item.subtitle ) ) ),
				item.shortcut && el( 'kbd', { className: 'herd-command-palette__kbd' }, item.shortcut ) );
			} ) ) )
			: el( 'p', { className: 'herd-command-palette__empty' }, query ? `No results match “${ query }”.` : 'No commands available.' ) ),
		el( 'div', { className: 'herd-command-palette__foot', 'aria-hidden': true },
			el( 'span', null, '↑↓ navigate' ),
			el( 'span', null, '↵ select' ),
			el( 'span', null, 'esc close' ) ) ) );
}
