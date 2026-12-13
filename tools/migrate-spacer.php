<?php
/**
 * Optional, idempotent Spacer removal migration.
 *
 * Usage: wp eval-file tools/migrate-spacer.php -- --dry-run
 *        wp eval-file tools/migrate-spacer.php -- --verify
 *        wp eval-file tools/migrate-spacer.php -- --acf-json=/path/to/acf-json [--dry-run|--verify]
 *
 * Database-backed fields are converted by default. Pass `--acf-json=<dir>` to
 * also convert source-controlled `acf-json/*.json` field groups from custom
 * `type: "spacer"` to portable native ACF `type: "message"` fields carrying the
 * `herd-spacer` wrapper class.
 */

if ( ! defined( 'WP_CLI' ) || ! WP_CLI ) {
	exit( 1 );
}
if ( ! function_exists( 'herd_editor_stored_fields' ) ) {
	WP_CLI::error( 'Activate Herd Editor before running this migration.' );
}

$args        = isset( $argv ) ? $argv : array();
$dry_run     = in_array( '--dry-run', $args, true );
$verify      = in_array( '--verify', $args, true );
$acf_json    = '';
foreach ( $args as $arg ) {
	if ( 0 === strpos( (string) $arg, '--acf-json=' ) ) {
		$acf_json = substr( (string) $arg, strlen( '--acf-json=' ) );
	}
}

if ( '' !== $acf_json ) {
	if ( ! is_dir( $acf_json ) ) {
		WP_CLI::error( 'ACF JSON directory not found: ' . $acf_json );
	}
	$convert_tree = static function ( array &$fields, callable $recurse, int &$count ) {
		foreach ( $fields as &$field ) {
			if ( ! is_array( $field ) ) {
				continue;
			}
			if ( isset( $field['type'] ) && 'spacer' === $field['type'] ) {
				$field              = herd_editor_spacer_update_field( $field );
				$field['type']      = 'message';
				$field['message']   = '';
				$field['esc_html']  = 0;
				unset( $field['herd_spacer_style'] );
				++$count;
			}
			if ( ! empty( $field['sub_fields'] ) && is_array( $field['sub_fields'] ) ) {
				$recurse( $field['sub_fields'], $recurse, $count );
			}
			if ( ! empty( $field['layouts'] ) && is_array( $field['layouts'] ) ) {
				foreach ( $field['layouts'] as &$layout ) {
					if ( ! empty( $layout['sub_fields'] ) && is_array( $layout['sub_fields'] ) ) {
						$recurse( $layout['sub_fields'], $recurse, $count );
					}
				}
				unset( $layout );
			}
		}
		unset( $field );
	};

	$files     = glob( rtrim( $acf_json, '/\\' ) . '/*.json' );
	$files     = is_array( $files ) ? $files : array();
	$remaining = 0;
	foreach ( $files as $file ) {
		$raw = file_get_contents( $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		if ( false === $raw ) {
			continue;
		}
		$group = json_decode( $raw, true );
		if ( ! is_array( $group ) || empty( $group['fields'] ) || ! is_array( $group['fields'] ) ) {
			continue;
		}
		$count = 0;
		$convert_tree( $group['fields'], $convert_tree, $count );
		if ( 0 === $count ) {
			continue;
		}
		$remaining += $count;
		WP_CLI::line( sprintf( '%s %d spacer(s) in %s', $verify ? 'Found' : ( $dry_run ? 'Would convert' : 'Converted' ), $count, basename( $file ) ) );
		if ( ! $dry_run && ! $verify ) {
			// ACF offers "Sync available" only for a file newer than the
			// database copy; an unchanged timestamp would hide the conversion.
			$group['modified'] = time();
			$encoded           = wp_json_encode( $group, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) . "\n";
			file_put_contents( $file, $encoded ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		}
	}
	if ( $verify ) {
		WP_CLI::line( sprintf( '%d acf-json Spacer field(s) remain.', $remaining ) );
		if ( $remaining > 0 ) {
			WP_CLI::halt( 1 );
		}
		WP_CLI::success( 'No acf-json Spacer fields remain.' );
		return;
	}
	WP_CLI::success( $dry_run ? 'ACF JSON dry run complete; no files changed.' : 'ACF JSON migration complete. Run again with --verify.' );
	return;
}

$state_key = 'herd_editor_spacer_migration_v1';
$state     = (array) get_option( $state_key, array( 'converted' => array() ) );
$found     = array_filter(
	herd_editor_stored_fields(),
	static function ( $field ) {
		return 'spacer' === $field['type'];
	}
);
if ( $verify ) {
	WP_CLI::line( sprintf( '%d database Spacer field(s) remain.', count( $found ) ) );
	if ( $found ) {
		WP_CLI::halt( 1 );
	}
	WP_CLI::success( 'No database-backed Spacer fields remain. Pass --acf-json=<dir> to verify JSON field groups.' );
	return;
}
foreach ( $found as $field ) {
	$key = ! empty( $field['key'] ) ? $field['key'] : (string) $field['ID'];
	if ( isset( $state['converted'][ $key ] ) ) {
		continue;
	}
	WP_CLI::line( sprintf( '%s %s (%s)', $dry_run ? 'Would convert' : 'Converting', $field['label'] ? $field['label'] : $key, $key ) );
	if ( $dry_run ) {
		continue;
	}
	$field             = herd_editor_spacer_update_field( $field );
	$field['type']     = 'message';
	$field['message']  = '';
	$field['esc_html'] = 0;
	unset( $field['herd_spacer_style'] );
	$result = acf_update_field( $field );
	if ( ! $result || 'message' !== acf_get_field( $field['ID'] )['type'] ) {
		WP_CLI::error( 'Failed converting ' . $key );
	}
	$state['converted'][ $key ] = time();
	update_option( $state_key, $state, false );
}
if ( $dry_run ) {
	WP_CLI::success( 'Dry run complete; no fields changed.' );
} else {
	WP_CLI::success( 'Migration complete. Run again with --verify.' );
}
