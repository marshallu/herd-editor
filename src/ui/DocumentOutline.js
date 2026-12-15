import { createElement, useState } from '@wordpress/element';
import { filterOutlineRows } from './outline-data.js';
import { Dashicon } from './primitives.js';

const el = createElement;

export function DocumentOutline( { rows, activeId = null, onSelect, onClose } ) {
	const [ filter, setFilter ] = useState( 'all' );
	const hiddenCount = rows.filter( ( row ) => row.hidden ).length;
	const issueCount = rows.filter( ( row ) => row.hasError ).length;
	const activeFilter = ( filter === 'hidden' && ! hiddenCount ) || ( filter === 'issues' && ! issueCount ) ? 'all' : filter;
	const visible = filterOutlineRows( rows, activeFilter );

	return el( 'aside', { className: 'herd-outline', 'aria-label': 'Document outline' },
		el( 'div', { className: 'herd-outline__header' },
			el( 'strong', { className: 'herd-outline__title' }, 'Outline' ),
			onClose && el( 'button', {
				type: 'button',
				className: 'herd-outline__close',
				'aria-label': 'Close outline',
				onClick: onClose,
			}, el( Dashicon, { icon: 'no-alt' } ) ) ),
		( hiddenCount > 0 || issueCount > 0 ) && el( 'div', { className: 'herd-outline__filters', role: 'group', 'aria-label': 'Filter outline' },
			el( 'button', {
				type: 'button',
				className: `herd-outline__filter${ activeFilter === 'all' ? ' is-on' : '' }`,
				'aria-pressed': activeFilter === 'all',
				onClick: () => setFilter( 'all' ),
			}, `All (${ rows.length })` ),
			hiddenCount > 0 && el( 'button', {
				type: 'button',
				className: `herd-outline__filter${ activeFilter === 'hidden' ? ' is-on' : '' }`,
				'aria-pressed': activeFilter === 'hidden',
				onClick: () => setFilter( 'hidden' ),
			}, `Hidden (${ hiddenCount })` ),
			issueCount > 0 && el( 'button', {
				type: 'button',
				className: `herd-outline__filter is-danger${ activeFilter === 'issues' ? ' is-on' : '' }`,
				'aria-pressed': activeFilter === 'issues',
				onClick: () => setFilter( 'issues' ),
			}, `Issues (${ issueCount })` ) ),
		visible.length
			? el( 'ol', null, visible.map( ( row ) => {
				const isActive = activeId === row.clientId;
				return el( 'li', {
					key: row.clientId,
					className: `${ isActive ? 'is-active' : '' }${ row.hidden ? ' is-hidden' : '' }`.trim() || undefined,
					style: { '--herd-outline-depth': row.ancestors.length },
				},
				el( 'button', {
					type: 'button',
					'aria-current': isActive ? 'location' : undefined,
					onClick: () => onSelect( row ),
				},
				el( 'span', { className: 'herd-outline__name' },
					row.title,
					row.hidden && el( 'span', { className: 'herd-badge herd-badge--muted' }, 'Hidden' ),
					row.hasError && el( 'span', { className: 'herd-badge herd-badge--danger' }, 'Issue' ) ),
				row.summary && el( 'small', null, row.summary ) ) );
			} ) )
			: el( 'p', { className: 'herd-outline__empty' }, 'No blocks in this view.' ) );
}
