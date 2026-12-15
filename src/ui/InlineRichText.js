/**
 * Lightweight inline rich-text editor for core/paragraph and core/heading.
 *
 * Replaces `@wordpress/block-editor`'s `RichText` so the Herd Editor screen
 * does not have to load `wp-block-editor` and its transitive Gutenberg script
 * tree on every page load.
 */

import { createElement, useEffect, useRef, useState } from '@wordpress/element';

const el = createElement;

/** Normalize browser-inserted empty placeholders (`<br>`, whitespace-only) to an empty string. */
export function normalizeRichTextHtml( html ) {
	const value = String( html ?? '' );
	if ( /^(?:<br\s*\/?>|\s|&nbsp;)*$/i.test( value ) ) return '';
	return value;
}

/** Reject unsafe link schemes while preserving relative, fragment, mailto, tel, and http(s) URLs. */
export function sanitizeLinkUrl( value ) {
	const trimmed = String( value ?? '' ).trim();
	if ( ! trimmed ) return '';
	if ( /^(?:javascript|vbscript|data):/i.test( trimmed ) ) return '';
	return trimmed;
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

function closestAnchor( selection, root ) {
	const anchor = selection?.anchorNode;
	if ( ! anchor || ! root ) return null;
	const element = anchor.nodeType === 1 ? anchor : anchor.parentElement;
	const found = element?.closest?.( 'a' ) || null;
	return found && root.contains( found ) ? found : null;
}

export function InlineRichText( { value = '', onChange, placeholder = '', 'aria-label': ariaLabel = '', singleLine = false, className = 'herd-richtext' } ) {
	const editorRef = useRef( null );
	const linkInputRef = useRef( null );
	const savedRangeRef = useRef( null );
	const editingAnchorRef = useRef( null );
	const [ linkOpen, setLinkOpen ] = useState( false );
	const [ linkUrl, setLinkUrl ] = useState( '' );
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

	useEffect( () => {
		if ( linkOpen ) {
			linkInputRef.current?.focus();
			linkInputRef.current?.select();
		}
	}, [ linkOpen ] );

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

	const restoreSelection = () => {
		const node = editorRef.current;
		if ( ! node ) return;
		node.focus();
		const range = savedRangeRef.current;
		const selection = window.getSelection?.();
		if ( range && selection ) {
			selection.removeAllRanges();
			selection.addRange( range );
		}
	};

	const openLinkBar = () => {
		const node = editorRef.current;
		const selection = window.getSelection?.();
		if ( selection && selection.rangeCount > 0 && node?.contains( selection.anchorNode ) ) {
			savedRangeRef.current = selection.getRangeAt( 0 ).cloneRange();
		} else {
			savedRangeRef.current = null;
		}
		const existing = closestAnchor( selection, node );
		editingAnchorRef.current = existing;
		setLinkUrl( existing?.getAttribute( 'href' ) || 'https://' );
		setLinkOpen( true );
	};

	const closeLinkBar = () => {
		setLinkOpen( false );
		restoreSelection();
		savedRangeRef.current = null;
		editingAnchorRef.current = null;
	};

	const applyLink = () => {
		const safe = sanitizeLinkUrl( linkUrl );
		const existing = editingAnchorRef.current;
		setLinkOpen( false );
		if ( ! safe ) {
			restoreSelection();
			savedRangeRef.current = null;
			editingAnchorRef.current = null;
			return;
		}
		if ( existing && editorRef.current?.contains( existing ) ) {
			existing.setAttribute( 'href', safe );
			restoreSelection();
			emit();
		} else {
			restoreSelection();
			runCommand( 'createLink', safe );
		}
		savedRangeRef.current = null;
		editingAnchorRef.current = null;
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
				openLinkBar();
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
			el( 'button', { type: 'button', className: `herd-richtext__tool${ linkOpen ? ' is-on' : '' }`, 'aria-expanded': linkOpen, onMouseDown: preventFocusLoss, onClick: () => ( linkOpen ? closeLinkBar() : openLinkBar() ), title: 'Link (Ctrl/Cmd+K)' }, 'Link' ),
			el( 'button', { type: 'button', className: 'herd-richtext__tool', onMouseDown: preventFocusLoss, onClick: () => runCommand( 'unlink' ), title: 'Remove link' }, 'Unlink' ) ),
		linkOpen && el( 'div', { className: 'herd-richtext__linkbar', role: 'region', 'aria-label': 'Insert link' },
			el( 'input', {
				ref: linkInputRef,
				type: 'url',
				className: 'herd-richtext__linkinput',
				value: linkUrl,
				placeholder: 'https://example.com',
				'aria-label': 'Link URL',
				onChange: ( event ) => setLinkUrl( event.target.value ),
				onKeyDown: ( event ) => {
					if ( event.key === 'Enter' ) {
						event.preventDefault();
						applyLink();
					} else if ( event.key === 'Escape' ) {
						event.preventDefault();
						closeLinkBar();
					}
				},
			} ),
			el( 'button', { type: 'button', className: 'button button-primary', onClick: applyLink }, 'Apply' ),
			el( 'button', { type: 'button', className: 'button', onClick: closeLinkBar }, 'Cancel' ) ),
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
