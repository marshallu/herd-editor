import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createBlock } from '../src/document.js';
import { searchRows } from '../src/ui/search.js';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const hasPhp = spawnSync( 'php', [ '-v' ] ).status === 0;

test( 'search retains a matched block’s ancestors without mounting a form', () => {
	const child = createBlock( 'acf/card', { data: { title: 'Summer programme' } } );
	const parent = createBlock( 'acf/section', {}, { selfClosing: false } );
	parent.innerBlocks = [ child ]; parent.innerContent = [ null ];
	const rows = searchRows( [ parent ], 'summer', { 'acf/card': { title: 'Card', registered: true }, 'acf/section': { title: 'Section', registered: true } } );
	assert.deepEqual( rows.map( ( row ) => row.block.clientId ), [ parent.clientId, child.clientId ] );
	assert.equal( rows[ 0 ].matches, false );
	assert.equal( rows[ 1 ].matches, true );
} );

test( 'search resolves ACF labels, choice labels, link values, and warnings', () => {
	const block = createBlock( 'acf/card', { anchor: 'same', data: { style: 'dark', _style: 'field_style', link: { title: 'Read story', url: 'https://example.test/story' }, _link: 'field_link' } } );
	const options = { acfFields: { field_style: { label: 'Colour scheme', choices: { dark: 'Dark mode' } }, field_link: { label: 'Feature link' } }, duplicateIds: new Set( [ 'same' ] ) };
	assert.equal( searchRows( [ block ], 'dark mode', { 'acf/card': { registered: true } }, options )[ 0 ].match.location, 'Colour scheme' );
	assert.equal( searchRows( [ block ], 'example.test', { 'acf/card': { registered: true } }, options )[ 0 ].match.location, 'Feature link' );
	assert.equal( searchRows( [ block ], 'duplicate anchor', { 'acf/card': { registered: true } }, options )[ 0 ].match.location, 'warning' );
} );

test( 'PHP field collection walks nested sub-fields and revision diffs number only repeater rows', { skip: ! hasPhp }, () => {
	const script = `
		define( 'ABSPATH', '/' );
		function is_multisite() { return false; }
		function plugin_dir_url( $f ) { return 'https://example.test/'; }
		function plugin_dir_path( $f ) { return dirname( $f ) . '/'; }
		function add_action() {}
		function add_filter( $tag, $cb = null ) { $GLOBALS['_filters'][ $tag ] = true; }
		function has_filter( $tag ) { return ! empty( $GLOBALS['_filters'][ $tag ] ); }
		function apply_filters( $tag, $value ) { return $value; }
		function register_activation_hook() {}
		function register_deactivation_hook() {}
		function wp_strip_all_tags( $s ) { return trim( strip_tags( (string) $s ) ); }
		function __( $s ) { return $s; }
		function wp_get_current_user() { return (object) array( 'ID' => 1 ); }
		require ${ JSON.stringify( `${ root }herd-editor.php` ) };

		$map = array();
		herd_editor_collect_search_fields( array(
			array(
				'key' => 'field_theme',
				'name' => 'style',
				'label' => 'Colour scheme',
				'choices' => array( 'dark' => 'Dark mode', 'light' => 'Light mode' ),
			),
			array(
				'key' => 'field_cards',
				'name' => 'cards',
				'label' => 'Cards',
				'sub_fields' => array(
					array( 'key' => 'field_card_heading', 'name' => 'heading', 'label' => 'Card heading' ),
				),
			),
			array( 'key' => 'field_column_heading', 'name' => 'column_2_heading', 'label' => 'Second column heading' ),
			array(
				'key' => 'field_modules',
				'label' => 'Modules',
				'layouts' => array(
					array(
						'sub_fields' => array(
							array( 'key' => 'field_quote', 'label' => 'Pull quote' ),
						),
					),
				),
			),
		), $map );

		$changes = herd_editor_revision_field_changes(
			array(
				'style' => 'light', '_style' => 'field_theme',
				'cards_0_heading' => 'Old', '_cards_0_heading' => 'field_card_heading',
				'column_2_heading' => 'Before', '_column_2_heading' => 'field_column_heading',
			),
			array(
				'style' => 'dark', '_style' => 'field_theme',
				'cards_0_heading' => 'New', '_cards_0_heading' => 'field_card_heading',
				'column_2_heading' => 'After', '_column_2_heading' => 'field_column_heading',
			),
			$map
		);

		$unrestricted = herd_editor_has_structural_restrictions( (object) array( 'ID' => 1 ) );
		add_filter( 'herd_editor_structural_policy', '__return_empty_array' );
		$restricted = herd_editor_has_structural_restrictions( (object) array( 'ID' => 1 ) );

		echo json_encode( array(
			'hasNestedRepeater' => isset( $map['field_card_heading'] ),
			'hasNestedFlex' => isset( $map['field_quote'] ),
			'changes' => $changes,
			'unrestricted' => $unrestricted,
			'restricted' => $restricted,
		) );
	`;
	const output = JSON.parse( execFileSync( 'php', [ '-r', script ], { encoding: 'utf8' } ) );
	assert.equal( output.hasNestedRepeater, true );
	assert.equal( output.hasNestedFlex, true );
	assert.deepEqual( output.changes, [
		{ label: 'Colour scheme', before: 'Light mode', after: 'Dark mode' },
		{ label: 'Card heading (#1)', before: 'Old', after: 'New' },
		{ label: 'Second column heading', before: 'Before', after: 'After' },
	] );
	assert.equal( output.unrestricted, false );
	assert.equal( output.restricted, true );
} );
