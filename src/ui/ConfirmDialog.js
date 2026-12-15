/** Accessible modal confirmation dialog replacing native window.confirm(). */

import { createElement, useEffect, useRef } from '@wordpress/element';

const el = createElement;

export function ConfirmDialog( {
	title,
	message,
	confirmLabel = 'Confirm',
	cancelLabel = 'Cancel',
	destructive = false,
	origin = null,
	onConfirm,
	onCancel,
} ) {
	const cancelRef = useRef( null );
	const confirmRef = useRef( null );

	useEffect( () => {
		/* A stray Enter should never confirm something destructive. */
		( destructive ? cancelRef : confirmRef ).current?.focus();
		return () => {
			if ( origin && origin.isConnected ) origin.focus();
		};
	}, [ origin ] );

	const onKeyDown = ( event ) => {
		if ( event.key === 'Escape' ) {
			event.preventDefault();
			onCancel();
			return;
		}
		if ( event.key !== 'Tab' ) return;
		const controls = [ cancelRef.current, confirmRef.current ].filter( Boolean );
		if ( controls.length < 2 ) return;
		const current = controls.indexOf( document.activeElement );
		event.preventDefault();
		const next = event.shiftKey
			? ( current <= 0 ? controls.length - 1 : current - 1 )
			: ( current === -1 || current >= controls.length - 1 ? 0 : current + 1 );
		controls[ next ].focus();
	};

	return el( 'div', {
		className: 'herd-modal',
		role: 'alertdialog',
		'aria-modal': true,
		'aria-labelledby': 'herd-confirm-title',
		'aria-describedby': 'herd-confirm-message',
		onMouseDown: ( event ) => {
			if ( event.target === event.currentTarget ) onCancel();
		},
		onKeyDown,
	},
	el( 'div', { className: 'herd-confirm-dialog' },
		el( 'h2', { id: 'herd-confirm-title' }, title ),
		el( 'p', { id: 'herd-confirm-message' }, message ),
		el( 'div', { className: 'herd-confirm-dialog__actions' },
			el( 'button', { ref: cancelRef, type: 'button', className: 'button', onClick: onCancel }, cancelLabel ),
			el( 'button', {
				ref: confirmRef,
				type: 'button',
				className: `button ${ destructive ? 'herd-btn--danger' : 'button-primary' }`,
				onClick: onConfirm,
			}, confirmLabel ) ) ) );
}
