<?php

/**
 * Return an ACF setting.
 *
 * @param string $name    Setting name.
 * @param mixed  $default Default value.
 * @return mixed
 */
function acf_get_setting( $name, $default = null ) {}

/**
 * Validate one ACF field value.
 *
 * @param mixed  $value Field value.
 * @param array<string, mixed> $field Field definition.
 * @param string $input Input name.
 * @return bool
 */
function acf_validate_value( $value, $field, $input ) {}

/**
 * Return a registered ACF field type.
 *
 * @param string $name Field type name.
 * @return object|false
 */
function acf_get_field_type( $name ) {}

/**
 * Render an ACF block.
 *
 * @param array<string, mixed>      $attributes     Block attributes.
 * @param string                    $content        Inner block content.
 * @param bool                      $is_preview     Whether rendering in editor preview mode.
 * @param int                       $post_id        Post ID.
 * @param object|null               $wp_block       Block instance.
 * @param array<string, mixed>|bool $context        Block context.
 * @param bool                      $is_ajax_render Whether rendering over AJAX.
 * @return string
 */
function acf_rendered_block( $attributes, $content = '', $is_preview = false, $post_id = 0, $wp_block = null, $context = false, $is_ajax_render = false ) {}
