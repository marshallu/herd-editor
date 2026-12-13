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
 * Rewrite the `<b>` and `<i>` that `execCommand` produces as the `<strong>` and
 * `<em>` Gutenberg's own formats write, so both editors save the same markup.
 *
 * Everything else is left exactly as found. This runs on content Gutenberg
 * wrote too -- link `data-*` attributes, highlight colours, footnote anchors,
 * inline images -- and a paragraph opened here must survive the trip back.
 */
export function normalizeInlineHtml( html, doc = document ) {
	const value = normalizeRichTextHtml( html );
	if ( ! /<\/?[bi][\s>]/i.test( value ) ) return value;
	const template = doc.createElement( 'template' );
	template.innerHTML = value;
	template.content.querySelectorAll( 'b, i' ).forEach( ( node ) => {
		const replacement = doc.createElement( node.tagName === 'B' ? 'strong' : 'em' );
		Array.from( node.attributes ).forEach( ( attr ) => replacement.setAttribute( attr.name, attr.value ) );
		replacement.append( ...node.childNodes );
		node.replaceWith( replacement );
	} );
	return template.innerHTML;
}

export function InlineRichText( { value = '', onChange, placeholder = '', 'aria-label': ariaLabel = '', singleLine = false, className = 'herd-richtext' } ) {
	const editorRef = useRef( null );
	/* null until the first value is written into the DOM. */
	const lastEmitted = useRef( null );

	useEffect( () => {
		const node = editorRef.current;
		if ( ! node ) return;
		const next = String( value ?? '' );
		/* Our own change coming back. The DOM may still hold the `<b>` that
		 * normalizeInlineHtml() rewrote, and replacing it mid-edit would throw
		 * the caret to the start. */
		if ( next === lastEmitted.current ) return;
		if ( node.innerHTML !== next ) {
			node.innerHTML = next;
		}
		lastEmitted.current = next;
	}, [ value ] );

	const emit = () => {
		const node = editorRef.current;
		if ( ! node ) return;
		const next = normalizeInlineHtml( node.innerHTML );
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
		if ( event.key === 'Enter' ) {
			/* A contentEditable div answers Enter with a nested <div>, and a
			 * <div> inside a <p> is invalid markup. A paragraph gets a line
			 * break, as Shift+Enter gives in Gutenberg; a heading gets nothing. */
			event.preventDefault();
			if ( ! singleLine ) runCommand( 'insertLineBreak' );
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

	/* Settle the DOM on the way out: the <b> left by execCommand becomes the
	 * <strong> already emitted, now that moving the caret no longer matters.
	 * Nothing is emitted here. Re-reading innerHTML would hand back the
	 * browser's spelling of untouched content (`<br />` as `<br>`, `&#8217;` as
	 * a bare quote) and dirty a post nobody edited. */
	const onBlur = () => {
		const node = editorRef.current;
		if ( node && /<\/?[bi][\s>]/i.test( node.innerHTML ) ) node.innerHTML = lastEmitted.current;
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
