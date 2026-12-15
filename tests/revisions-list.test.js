import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { decorateRevisionsList, parseRevisionItem } from '../src/rail.js';

function createPanel( html ) {
	const dom = new JSDOM( `<!doctype html><body><div id="herd-panel-history">${ html }</div></body>` );
	globalThis.document = dom.window.document;
	globalThis.window = dom.window;
	return dom.window.document.getElementById( 'herd-panel-history' );
}

test( 'parseRevisionItem extracts date link, revision id, clean author/age metadata, and current flag', () => {
	const panel = createPanel( `
		<div id="revisionsdiv" class="postbox">
			<div class="inside">
				<ul class="post-revisions">
					<li>
						<img alt="" src="" class="avatar avatar-24 photo" height="24" width="24" />
						Christopher McComas, 1 year ago (<a href="https://example.edu/wp-admin/revision.php?revision=402">June 23, 2025 @ 10:39:58</a>) [Current Revision]
					</li>
				</ul>
			</div>
		</div>
	` );
	const item = panel.querySelector( 'li' );
	const parsed = parseRevisionItem( item );

	assert.equal( parsed.revisionId, '402' );
	assert.equal( parsed.dateText, 'June 23, 2025 @ 10:39:58' );
	assert.equal( parsed.metaText, 'Christopher McComas · 1 year ago' );
	assert.equal( parsed.isCurrent, true );
} );

test( 'decorateRevisionsList builds clean Herd rows, preserves native links, wires Compare, and is idempotent', () => {
	const panel = createPanel( `
		<div id="revisionsdiv" class="postbox">
			<div class="inside">
				<ul class="post-revisions">
					<li>
						<img alt="" src="" class="avatar avatar-24 photo" height="24" width="24" />
						Christopher McComas, 1 year ago (<a href="https://example.edu/wp-admin/revision.php?revision=402">June 23, 2025 @ 10:39:58</a>)
					</li>
					<li>
						<img alt="" src="" class="avatar avatar-24 photo" height="24" width="24" />
						Christopher McComas, 1 year ago (<a href="https://example.edu/wp-admin/revision.php?revision=398">June 23, 2025 @ 10:38:24</a>)
					</li>
				</ul>
			</div>
		</div>
	` );

	const compared = [];
	decorateRevisionsList( panel, ( id ) => compared.push( id ) );
	decorateRevisionsList( panel, ( id ) => compared.push( id ) );

	const items = panel.querySelectorAll( '.herd-rev__item' );
	assert.equal( items.length, 2 );
	assert.equal( panel.querySelectorAll( 'img.avatar' ).length, 0 );

	const firstLink = items[ 0 ].querySelector( 'a.herd-rev__date' );
	assert.equal( firstLink.getAttribute( 'href' ), 'https://example.edu/wp-admin/revision.php?revision=402' );
	assert.equal( firstLink.textContent, 'June 23, 2025 @ 10:39:58' );
	assert.equal( items[ 0 ].querySelector( '.herd-rev__meta' ).textContent, 'Christopher McComas · 1 year ago' );

	items[ 1 ].querySelector( '.herd-rev__compare' ).click();
	assert.deepEqual( compared, [ '398' ] );
} );
