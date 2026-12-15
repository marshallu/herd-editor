import test from 'node:test';
import assert from 'node:assert/strict';
import { createBlock } from '../src/document.js';
import { filterOutlineRows, outlineRows } from '../src/ui/outline-data.js';

test( 'outline rows preserve tree order and ancestry', () => {
	const child = createBlock( 'acf/card', { data: { title: 'Summer' } } );
	const parent = createBlock( 'acf/section', {}, { selfClosing: false } );
	parent.innerBlocks = [ child ]; parent.innerContent = [ null ];
	const rows = outlineRows( [ parent ], { 'acf/card': { title: 'Card', registered: true }, 'acf/section': { title: 'Section', registered: true } } );
	assert.deepEqual( rows.map( ( row ) => row.title ), [ 'Section', 'Card' ] );
	assert.deepEqual( rows[ 1 ].ancestors, [ parent.clientId ] );
} );

test( 'outline marks validation errors and duplicate anchors and filters by state', () => {
	const clean = createBlock( 'acf/hero', { data: { title: 'Welcome' } } );
	const errored = createBlock( 'acf/card', { anchor: 'dup', data: { title: 'Details' } } );
	const rows = outlineRows(
		[ clean, errored ],
		{ 'acf/hero': { title: 'Hero', registered: true }, 'acf/card': { title: 'Card', registered: true } },
		[],
		[],
		{ errorBlockIds: new Set( [ clean.clientId ] ), duplicateIds: new Set( [ 'dup' ] ) }
	);
	assert.equal( rows[ 0 ].hasError, true );
	assert.equal( rows[ 1 ].hasError, true );
	assert.equal( rows[ 1 ].anchor, 'dup' );
	assert.equal( filterOutlineRows( rows, 'issues' ).length, 2 );
	assert.equal( filterOutlineRows( rows, 'hidden' ).length, 0 );
	assert.equal( filterOutlineRows( [ { ...rows[ 0 ], hidden: true }, rows[ 1 ] ], 'hidden' ).length, 1 );
} );
