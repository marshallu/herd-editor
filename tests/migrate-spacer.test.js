import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath( new URL( '..', import.meta.url ) );
const hasPhp = spawnSync( 'php', [ '-v' ] ).status === 0;

/*
 * The tool runs under `wp eval-file`. This is the least of WordPress and WP-CLI
 * it touches on the acf-json path, so the real file runs unmodified.
 */
const bootstrap = `<?php
define( 'ABSPATH', '/' );
define( 'WP_CLI', true );
define( 'HERD_EDITOR_FILE', __FILE__ );
class WP_CLI {
	public static function line( $m ) { echo $m, "\\n"; }
	public static function success( $m ) { echo 'Success: ', $m, "\\n"; }
	public static function error( $m ) { fwrite( STDERR, $m ); exit( 1 ); }
	public static function halt( $c ) { exit( $c ); }
}
function add_filter() {}
function add_action() {}
function register_activation_hook() {}
function register_deactivation_hook() {}
function __( $s ) { return $s; }
function wp_json_encode( $d, $f = 0 ) { return json_encode( $d, $f ); }
require ${ JSON.stringify( join( root, 'includes/herd-editor-spacer.php' ) ) };
if ( ! function_exists( 'herd_editor_stored_fields' ) ) { function herd_editor_stored_fields() { return array(); } }
$argv = array_slice( $argv, 1 );
require ${ JSON.stringify( join( root, 'tools/migrate-spacer.php' ) ) };
`;

test( 'converting acf-json spacers marks the field group newer, so ACF offers to sync it', { skip: ! hasPhp && 'php is not installed' }, () => {
	const dir = mkdtempSync( join( tmpdir(), 'herd-acf-json-' ) );
	try {
		const runner = join( dir, 'run.php' );
		writeFileSync( runner, bootstrap );
		const json = join( dir, 'json' );
		execFileSync( 'mkdir', [ json ] );
		const group = { key: 'group_1', title: 'Cards', fields: [
			{ key: 'field_s', label: 'Gap', name: 'gap', type: 'spacer', herd_spacer_style: 'line', wrapper: { width: '', class: '', id: '' } },
		], modified: 1700000000 };
		writeFileSync( join( json, 'group_1.json' ), JSON.stringify( group ) );

		const before = Math.floor( Date.now() / 1000 );
		execFileSync( 'php', [ runner, `--acf-json=${ json }` ], { encoding: 'utf8' } );
		const after = JSON.parse( readFileSync( join( json, 'group_1.json' ), 'utf8' ) );

		assert.equal( after.fields[ 0 ].type, 'message' );
		assert.equal( after.fields[ 0 ].wrapper.class, 'herd-spacer herd-spacer--line' );
		assert.ok( after.modified >= before, `modified ${ after.modified } is not newer than ${ before }` );
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
} );
