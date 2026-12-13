/**
 * Lightweight inline rich-text editor for core/paragraph and core/heading.
 *
 * Replaces `@wordpress/block-editor`'s `RichText` so the Herd Editor screen
 * does not have to load `wp-block-editor` and its transitive Gutenberg script
 * tree on every page load.
 */

import { createElement, useEffect, useRef } from '@wordpress/element';

const el = createElement;

/** Normalize browser-inserted empty placeholders (`<br>`, whitespace-only) to an empty string. */
export function normalizeRichTextHtml( html ) {
	const value = String( html ?? '' );
	if ( /^(?:<br\s*\/?>|\s|&nbsp;)*$/i.test( value ) ) return '';
	return value;
}

/**
 * Strip unsafe elements and attributes from inline HTML pasted or typed into a
 * single-block paragraph or heading. Keeps only standard inline formatting tags.
 */
export function sanitizeInlineHtml( html, doc = document ) {
	const raw = String( html ?? '' );
	if ( ! raw ) return '';
	const template = doc.createElement( 'template' );
	template.innerHTML = raw;
	const allowed = new Set( [ 'STRONG', 'B', 'EM', 'I', 'A', 'CODE', 'S', 'DEL', 'SUB', 'SUP', 'MARK', 'BR', 'SPAN' ] );

	const cleanNode = ( node ) => {
		if ( node.nodeType === 3 ) return;
		if ( node.nodeType !== 1 ) {
			node.remove();
			return;
		}
		Array.from( node.childNodes ).forEach( cleanNode );
		const tag = node.tagName.toUpperCase();
		if ( ! allowed.has( tag ) ) {
			if ( tag === 'SCRIPT' || tag === 'STYLE' ) {
				node.remove();
				return;
			}
			node.replaceWith( ...Array.from( node.childNodes ) );
			return;
		}
		Array.from( node.attributes ).forEach( ( attr ) => {
			const name = attr.name.toLowerCase();
			if ( tag === 'A' && ( name === 'href' || name === 'target' || name === 'rel' ) ) {
				if ( name === 'href' && /^\s*javascript:/i.test( attr.value ) ) {
					node.removeAttribute( attr.name );
				}
				return;
			}
			node.removeAttribute( attr.name );
		} );
	};

	Array.from( template.content.childNodes ).forEach( cleanNode );
	return normalizeRichTextHtml( template.innerHTML );
}

export function InlineRichText( { value = '', onChange, placeholder = '', 'aria-label': ariaLabel = '', singleLine = false, className = 'herd-richtext' } ) {
	const editorRef = useRef( null );
	const lastEmitted = useRef( value );

	useEffect( () => {
		const node = editorRef.current;
		if ( ! node ) return;
		const next = String( value ?? '' );
		if ( next === lastEmitted.current && node.innerHTML === next ) return;
		if ( node.innerHTML !== next ) {
			node.innerHTML = next;
		}
		lastEmitted.current = next;
	}, [ value ] );

	const emit = () => {
		const node = editorRef.current;
		if ( ! node ) return;
		const next = normalizeRichTextHtml( node.innerHTML );
		if ( next !== lastEmitted.current ) {
			lastEmitted.current = next;
			onChange?.( next );
		}
	};

	const runCommand = ( command, commandValue = null ) => {
		const node = editorRef.current;
		if ( ! node ) return;
		node.focus();
		if ( typeof document.execCommand === 'function' ) {
			document.execCommand( command, false, commandValue );
		}
		emit();
	};

	const toggleLink = () => {
		const url = window.prompt?.( 'Enter link URL (https://…):', 'https://' );
		if ( ! url ) return;
		const trimmed = url.trim();
		if ( ! trimmed || /^\s*javascript:/i.test( trimmed ) ) return;
		runCommand( 'createLink', trimmed );
	};

	const onKeyDown = ( event ) => {
		if ( singleLine && event.key === 'Enter' ) {
			event.preventDefault();
			return;
		}
		if ( ( event.metaKey || event.ctrlKey ) && ! event.altKey ) {
			const key = event.key.toLowerCase();
			if ( key === 'b' ) {
				event.preventDefault();
				runCommand( 'bold' );
			} else if ( key === 'i' ) {
				event.preventDefault();
				runCommand( 'italic' );
			} else if ( key === 'k' ) {
				event.preventDefault();
				toggleLink();
			}
		}
	};

	const onPaste = ( event ) => {
		event.preventDefault();
		const text = event.clipboardData?.getData( 'text/plain' ) || '';
		const clean = singleLine ? text.replace( /[\r\n]+/g, ' ' ) : text;
		if ( typeof document.execCommand === 'function' ) {
			document.execCommand( 'insertText', false, clean );
		} else if ( editorRef.current ) {
			editorRef.current.textContent = ( editorRef.current.textContent || '' ) + clean;
		}
		emit();
	};

	const onBlur = () => {
		const node = editorRef.current;
		if ( ! node ) return;
		const sanitized = sanitizeInlineHtml( node.innerHTML );
		if ( node.innerHTML !== sanitized ) {
			node.innerHTML = sanitized;
		}
		if ( sanitized !== lastEmitted.current ) {
			lastEmitted.current = sanitized;
			onChange?.( sanitized );
		}
	};

	const preventFocusLoss = ( event ) => event.preventDefault();

	return el( 'div', { className: 'herd-richtext-wrap' },
		el( 'div', { className: 'herd-richtext__toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
			el( 'button', { type: 'button', className: 'herd-richtext__tool', onMouseDown: preventFocusLoss, onClick: () => runCommand( 'bold' ), title: 'Bold (Ctrl/Cmd+B)' }, el( 'strong', null, 'B' ) ),
			el( 'button', { type: 'button', className: 'herd-richtext__tool', onMouseDown: preventFocusLoss, onClick: () => runCommand( 'italic' ), title: 'Italic (Ctrl/Cmd+I)' }, el( 'em', null, 'I' ) ),
			el( 'button', { type: 'button', className: 'herd-richtext__tool', onMouseDown: preventFocusLoss, onClick: toggleLink, title: 'Link (Ctrl/Cmd+K)' }, 'Link' ),
			el( 'button', { type: 'button', className: 'herd-richtext__tool', onMouseDown: preventFocusLoss, onClick: () => runCommand( 'unlink' ), title: 'Remove link' }, 'Unlink' ) ),
		el( 'div', {
			ref: editorRef,
			className,
			contentEditable: true,
			suppressContentEditableWarning: true,
			role: 'textbox',
			'aria-multiline': ! singleLine,
			'aria-label': ariaLabel,
			'data-placeholder': placeholder,
			onInput: emit,
			onBlur,
			onKeyDown,
			onPaste,
		} ) );
}
