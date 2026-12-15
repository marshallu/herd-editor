/** Pure outline derivation from the parsed document; it does not touch forms. */

import { adapterFor } from '../adapters.js';
import { anchorOf } from './anchors.js';
import { bodyFor, isHidden, titleFor } from './blocks.js';
import { blockSummary } from './summary.js';

export function outlineRows( blocks, blockTypes = {}, ancestors = [], result = [], options = {} ) {
	const errorBlockIds = options.errorBlockIds || null;
	const duplicateIds = options.duplicateIds || null;
	for ( const block of blocks || [] ) {
		if ( !block.name ) continue;
		const metadata = blockTypes[ block.name ] || {};
		const adapter = adapterFor( block, metadata );
		const anchor = anchorOf( block );
		const hasError = Boolean( errorBlockIds?.has( block.clientId ) || ( anchor && duplicateIds?.has( anchor ) ) );
		result.push( {
			clientId: block.clientId,
			title: titleFor( block, blockTypes ),
			summary: blockSummary( block, adapter.id, bodyFor( block ) ),
			hidden: isHidden( block ),
			hasError,
			anchor,
			ancestors: ancestors.map( ( item ) => item.clientId ),
		} );
		outlineRows( block.innerBlocks, blockTypes, [ ...ancestors, block ], result, options );
	}
	return result;
}

export function filterOutlineRows( rows, filter = 'all' ) {
	if ( filter === 'hidden' ) return ( rows || [] ).filter( ( row ) => row.hidden );
	if ( filter === 'issues' ) return ( rows || [] ).filter( ( row ) => row.hasError );
	return rows || [];
}
