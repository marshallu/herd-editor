<?php
/**
 * Full-page live split-screen preview for Herd Editor.
 *
 * Renders the editor's current serialized Gutenberg markup (`post_content`) and
 * unsaved title through WordPress's own front-end preview route (`template_redirect`)
 * for the current authenticated editor. The unsaved document waits in a
 * 15-minute transient bound to that user and post; the post itself and its
 * saved `post_content` are never written.
 *
 * @package herd-editor
 */

defined( 'ABSPATH' ) || exit;

/**
 * Validate top-level block client IDs supplied by the editor for preview sync.
 *
 * @param mixed $raw JSON string or array of block client IDs.
 * @return array<int, string>
 */
function herd_editor_live_preview_sanitize_client_ids( $raw ) {
	if ( is_string( $raw ) ) {
		$decoded = json_decode( $raw, true );
	} elseif ( is_array( $raw ) ) {
		$decoded = $raw;
	} else {
		return array();
	}

	if ( ! is_array( $decoded ) ) {
		return array();
	}

	$ids = array();
	foreach ( $decoded as $candidate ) {
		if ( ! is_string( $candidate ) ) {
			continue;
		}
		$candidate = trim( $candidate );
		if ( '' === $candidate || ! preg_match( '/^[A-Za-z0-9_-]{1,80}$/', $candidate ) ) {
			continue;
		}
		$ids[] = $candidate;
		if ( count( $ids ) >= 500 ) {
			break;
		}
	}

	return $ids;
}

/**
 * Attach a preview-only `data-herd-preview-block` marker to one rendered block.
 *
 * Injects directly onto the first visible HTML opening tag whenever possible so
 * theme flex, grid, and sibling CSS selectors behave identically to the live page.
 * Empty output (such as a hidden ACF block) gets a zero-layout hidden marker so
 * the bridge script knows the block exists without altering layout.
 *
 * @param string $html      Rendered HTML from `render_block`.
 * @param string $client_id Top-level Herd block client ID.
 * @return string
 */
function herd_editor_live_preview_annotate_markup( $html, $client_id ) {
	$html      = (string) $html;
	$client_id = trim( (string) $client_id );
	if ( '' === $client_id || ! preg_match( '/^[A-Za-z0-9_-]{1,80}$/', $client_id ) ) {
		return $html;
	}

	$attr = ' data-herd-preview-block="' . esc_attr( $client_id ) . '"';

	if ( '' === trim( $html ) ) {
		return '<span' . $attr . ' data-herd-preview-hidden="1" hidden></span>';
	}

	/*
	 * Walk past leading whitespace, HTML comments, and inline style/script tags
	 * so the marker lands on the actual rendered element.
	 */
	$offset = 0;
	$length = strlen( $html );
	$skip   = array( 'style', 'script', 'link', 'meta', 'noscript', 'template' );

	while ( $offset < $length ) {
		if ( preg_match( '/\G\s+/s', $html, $match, 0, $offset ) ) {
			$offset += strlen( $match[0] );
			continue;
		}
		if ( preg_match( '/\G<!--.*?-->/s', $html, $match, 0, $offset ) ) {
			$offset += strlen( $match[0] );
			continue;
		}
		if ( preg_match( '/\G<(style|script|noscript|template)\b[^>]*>.*?<\/\1>/is', $html, $match, 0, $offset ) ) {
			$offset += strlen( $match[0] );
			continue;
		}
		if ( preg_match( '/\G<([a-z][a-z0-9:-]*)(?=[\s\/>])([^>]*)>/is', $html, $match, 0, $offset ) ) {
			$tag = strtolower( $match[1] );
			if ( in_array( $tag, $skip, true ) ) {
				$offset += strlen( $match[0] );
				continue;
			}
			if ( false !== stripos( $match[2], 'data-herd-preview-block=' ) ) {
				return $html;
			}
			$insert_at = $offset + 1 + strlen( $match[1] );
			return substr( $html, 0, $insert_at ) . $attr . substr( $html, $insert_at );
		}
		break;
	}

	return '<div' . $attr . ' data-herd-preview-wrapper="1">' . $html . '</div>';
}

/**
 * Request-local state holder for an active full-page live preview render.
 *
 * @param array<string, mixed>|null $next Optional state update.
 * @return array<string, mixed>|null
 */
function herd_editor_live_preview_state( $next = null ) {
	static $state = null;
	if ( null !== $next ) {
		$state = $next;
	}
	return $state;
}

/**
 * Whether this request renders Herd's live split-screen preview.
 *
 * The preview reloads the page each time an editor pauses typing, so a theme
 * can use this to skip analytics and other tracking that would count every
 * reload as a visit. True from `template_redirect` onward.
 *
 * @return bool
 */
function herd_editor_is_live_preview() {
	return null !== herd_editor_live_preview_state();
}

/**
 * Create or update a short-lived, user-bound full-page live preview token.
 *
 * Reuses the session's existing transient token when supplied and verified for
 * the same user and post so rapid typing does not accumulate transients.
 *
 * @return void
 */
function herd_editor_ajax_create_page_preview() {
	// phpcs:ignore WordPress.Security.NonceVerification.Missing -- verified immediately below against the post's preview nonce.
	$post_id = isset( $_POST['postId'] ) ? absint( $_POST['postId'] ) : 0;
	$post    = $post_id ? get_post( $post_id ) : null;
	if ( ! $post || ! herd_editor_supports_post( $post ) ) {
		wp_send_json_error( array( 'message' => __( 'You cannot preview this post.', 'herd-editor' ) ), 403 );
	}
	check_ajax_referer( 'herd_editor_preview_' . $post_id, 'nonce' );

	// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- filtered below exactly as saving would filter it.
	$content = isset( $_POST['content'] ) ? (string) wp_unslash( $_POST['content'] ) : '';
	/*
	 * Saving runs content through KSES for anyone without `unfiltered_html`.
	 * Preview it the same way, so it never shows markup the save will strip.
	 */
	if ( ! current_user_can( 'unfiltered_html' ) ) {
		$content = wp_kses_post( $content );
	}
	$title      = isset( $_POST['title'] ) ? sanitize_text_field( wp_unslash( $_POST['title'] ) ) : '';
	// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- JSON array validated per-element by herd_editor_live_preview_sanitize_client_ids().
	$client_ids = isset( $_POST['clientIds'] ) ? herd_editor_live_preview_sanitize_client_ids( wp_unslash( $_POST['clientIds'] ) ) : array();
	$existing   = isset( $_POST['token'] ) ? sanitize_text_field( wp_unslash( $_POST['token'] ) ) : '';
	$seq        = isset( $_POST['seq'] ) ? absint( $_POST['seq'] ) : 0;
	$user_id    = get_current_user_id();

	$token = '';
	$prior = null;
	if ( preg_match( '/^[A-Za-z0-9]{24,64}$/', $existing ) ) {
		$stored = get_transient( 'herd_page_preview_' . $existing );
		if ( is_array( $stored ) && (int) ( $stored['user'] ?? 0 ) === $user_id && (int) ( $stored['post'] ?? 0 ) === $post_id ) {
			$token = $existing;
			$prior = $stored;
		}
	}
	if ( '' === $token ) {
		$token = wp_generate_password( 32, false, false );
	}

	/*
	 * The editor abandons a request once a newer edit supersedes it, but this
	 * handler still runs to the end. When that older request lands after the
	 * newer one, writing it would put stale content behind the token.
	 */
	if ( $prior && $seq > 0 && $seq <= (int) ( $prior['seq'] ?? 0 ) ) {
		$rev = (string) ( $prior['rev'] ?? '' );
	} else {
		$rev = wp_generate_password( 8, false, false );
		set_transient(
			'herd_page_preview_' . $token,
			array(
				'post'       => $post_id,
				'user'       => $user_id,
				'content'    => $content,
				'title'      => $title,
				'client_ids' => $client_ids,
				'rev'        => $rev,
				'seq'        => $seq,
			),
			15 * MINUTE_IN_SECONDS
		);
	}

	$preview_base = get_preview_post_link( $post );
	$frame_url    = $preview_base
		? add_query_arg(
			array(
				'herd_page_preview' => $token,
				'herd_preview_rev'  => $rev,
			),
			$preview_base
		)
		: add_query_arg(
			array(
				'action' => 'herd_editor_page_preview_frame',
				'token'  => $token,
				'rev'    => $rev,
			),
			admin_url( 'admin-ajax.php' )
		);

	wp_send_json_success(
		array(
			'token'    => $token,
			'frameUrl' => $frame_url,
			'viewable' => (bool) $preview_base,
		)
	);
}
add_action( 'wp_ajax_herd_editor_create_page_preview', 'herd_editor_ajax_create_page_preview' );

/**
 * Filter the post title during a live page preview request.
 *
 * @param string $title   Original title.
 * @param int    $post_id Post ID being titled.
 * @return string
 */
function herd_editor_live_preview_filter_title( $title, $post_id = 0 ) {
	$state = herd_editor_live_preview_state();
	if ( ! is_array( $state ) || '' === (string) ( $state['title'] ?? '' ) ) {
		return $title;
	}
	if ( (int) $post_id === (int) $state['post_id'] ) {
		return (string) $state['title'];
	}
	return $title;
}

/**
 * Whether the current `the_content` call renders the previewed post.
 *
 * @param mixed $state Live preview state.
 * @return bool
 */
function herd_editor_live_preview_is_previewed_post( $state ) {
	$current = get_post();
	return is_array( $state ) && $current && (int) $current->ID === (int) $state['post_id'];
}

/**
 * Enter preview block-tracking scope right before core `do_blocks` runs on `the_content`.
 *
 * A block template may itself run `the_content` on a field while the page's
 * content is rendering. That nested call only deepens the scope: resetting it
 * would restart the top-level count, and leaving it would stop tracking for
 * every block after this one.
 *
 * @param string $content Post content.
 * @return string
 */
function herd_editor_live_preview_begin_content( $content ) {
	$state = herd_editor_live_preview_state();
	if ( ! herd_editor_live_preview_is_previewed_post( $state ) ) {
		return $content;
	}
	if ( ! empty( $state['in_content'] ) ) {
		$state['content_depth'] = (int) ( $state['content_depth'] ?? 1 ) + 1;
	} else {
		$state['in_content']    = true;
		$state['content_depth'] = 1;
		$state['depth']         = 0;
		$state['top_index']     = 0;
	}
	herd_editor_live_preview_state( $state );
	return $content;
}

/**
 * Leave preview block-tracking scope after `do_blocks` finishes on `the_content`.
 *
 * @param string $content Rendered content.
 * @return string
 */
function herd_editor_live_preview_end_content( $content ) {
	$state = herd_editor_live_preview_state();
	if ( ! herd_editor_live_preview_is_previewed_post( $state ) || empty( $state['in_content'] ) ) {
		return $content;
	}
	$state['content_depth'] = (int) ( $state['content_depth'] ?? 1 ) - 1;
	if ( $state['content_depth'] <= 0 ) {
		$state['in_content']    = false;
		$state['content_depth'] = 0;
		$state['depth']         = 0;
	}
	herd_editor_live_preview_state( $state );
	return $content;
}

/**
 * Track block nesting depth while rendering the previewed post's content.
 *
 * @param array<string, mixed> $parsed_block Parsed block array.
 * @return array<string, mixed>
 */
function herd_editor_live_preview_track_block_open( $parsed_block ) {
	$state = herd_editor_live_preview_state();
	if ( is_array( $state ) && ! empty( $state['in_content'] ) && ! empty( $parsed_block['blockName'] ) ) {
		$state['depth'] = (int) $state['depth'] + 1;
		herd_editor_live_preview_state( $state );
	}
	return $parsed_block;
}

/**
 * Annotate top-level rendered blocks inside the previewed post's content.
 *
 * @param string               $block_content Rendered block HTML.
 * @param array<string, mixed> $block         Parsed block array.
 * @return string
 */
function herd_editor_live_preview_annotate_block( $block_content, $block ) {
	$state = herd_editor_live_preview_state();
	if ( ! is_array( $state ) || empty( $state['in_content'] ) || empty( $block['blockName'] ) ) {
		return $block_content;
	}

	$depth          = max( 0, (int) $state['depth'] - 1 );
	$state['depth'] = $depth;

	if ( 0 === $depth ) {
		$index              = (int) $state['top_index'];
		$state['top_index'] = $index + 1;
		herd_editor_live_preview_state( $state );

		$client_ids = is_array( $state['client_ids'] ) ? $state['client_ids'] : array();
		if ( isset( $client_ids[ $index ] ) ) {
			return herd_editor_live_preview_annotate_markup( $block_content, $client_ids[ $index ] );
		}
		return $block_content;
	}

	herd_editor_live_preview_state( $state );
	return $block_content;
}

/**
 * Print the preview-only stylesheet and same-origin postMessage bridge.
 *
 * Keeps scroll position steady across double-buffered reloads, highlights the
 * active block on request, and forwards clicks back to Herd Editor so clicking
 * a section opens its ACF form.
 *
 * @return void
 */
function herd_editor_live_preview_bridge_markup() {
	?>
<style id="herd-live-preview-bridge-style">
	[data-herd-preview-block] {
		transition: outline-color 120ms ease-out;
	}
	@media (hover: hover) {
		[data-herd-preview-block]:hover {
			cursor: pointer;
			outline: 2px dashed rgba(0, 177, 64, 0.55);
			outline-offset: -2px;
		}
	}
	[data-herd-preview-block].herd-preview-is-active {
		outline: 2px solid #00b140 !important;
		outline-offset: -2px !important;
	}
	<?php
	if ( function_exists( 'herd_editor_preview_reveal_css' ) ) {
		echo herd_editor_preview_reveal_css(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static CSS rule.
	}
	?>
</style>
<script id="herd-live-preview-bridge-script">
(function () {
	if (window.parent === window) return;
	var origin = window.location.origin;
	var activeEl = null;
	var scrollPending = false;

	function post(payload) {
		try {
			window.parent.postMessage(payload, origin);
		} catch (e) {}
	}

	function findBlockEl(clientId) {
		if (!clientId) return null;
		var nodes = document.querySelectorAll('[data-herd-preview-block]');
		for (var i = 0; i < nodes.length; i++) {
			if (nodes[i].getAttribute('data-herd-preview-block') === clientId) {
				return nodes[i];
			}
		}
		return null;
	}

	function highlight(clientId, shouldScroll, instant) {
		if (activeEl) {
			activeEl.classList.remove('herd-preview-is-active');
			activeEl = null;
		}
		var target = findBlockEl(clientId);
		if (!target || target.hasAttribute('data-herd-preview-hidden')) return;
		activeEl = target;
		activeEl.classList.add('herd-preview-is-active');
		if (shouldScroll && typeof target.scrollIntoView === 'function') {
			target.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'center' });
		}
	}

	window.addEventListener('message', function (event) {
		if (event.origin !== origin || !event.data || typeof event.data !== 'object') return;
		var msg = event.data;
		if (msg.type === 'herd-preview:highlight') {
			highlight(String(msg.clientId || ''), Boolean(msg.scroll), Boolean(msg.instant));
		} else if (msg.type === 'herd-preview:scroll-restore') {
			var y = Number(msg.scrollY);
			if (Number.isFinite(y) && y >= 0) {
				window.scrollTo(0, y);
			}
		}
	});

	window.addEventListener('scroll', function () {
		if (scrollPending) return;
		scrollPending = true;
		window.requestAnimationFrame(function () {
			scrollPending = false;
			post({ type: 'herd-preview:scroll', scrollY: window.scrollY || window.pageYOffset || 0 });
		});
	}, { passive: true });

	document.addEventListener('click', function (event) {
		var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
		if (link && (event.metaKey || event.ctrlKey || event.shiftKey)) {
			return;
		}
		var block = event.target && event.target.closest ? event.target.closest('[data-herd-preview-block]') : null;
		if (block) {
			var id = block.getAttribute('data-herd-preview-block');
			if (id) {
				event.preventDefault();
				post({ type: 'herd-preview:select', clientId: id });
				return;
			}
		}
		if (link) {
			event.preventDefault();
		}
	}, true);

	post({ type: 'herd-preview:ready' });
})();
</script>
	<?php
}

/**
 * Intercept front-end preview requests carrying `herd_page_preview` and swap in
 * the editor's unsaved content in memory before the theme template renders.
 *
 * @return void
 */
function herd_editor_boot_page_preview() {
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- capability proof is the user-bound transient token verified below.
	if ( is_admin() || empty( $_GET['herd_page_preview'] ) ) {
		return;
	}
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- verified against user-bound transient below.
	$token   = sanitize_text_field( wp_unslash( $_GET['herd_page_preview'] ) );
	$preview = $token ? get_transient( 'herd_page_preview_' . $token ) : false;
	if (
		! is_user_logged_in()
		|| ! is_array( $preview )
		|| (int) ( $preview['user'] ?? 0 ) !== get_current_user_id()
		|| ! current_user_can( 'edit_post', (int) ( $preview['post'] ?? 0 ) )
	) {
		wp_die( esc_html__( 'This live preview has expired.', 'herd-editor' ), 403 );
	}

	set_transient( 'herd_page_preview_' . $token, $preview, 15 * MINUTE_IN_SECONDS );
	// phpcs:ignore WordPressVIPMinimum.UserExperience.AdminBarRemoval.RemovalDetected -- live split-screen preview iframe only.
	show_admin_bar( false );
	nocache_headers();
	send_frame_options_header();

	$post_id = (int) $preview['post'];
	$content = (string) ( $preview['content'] ?? '' );
	$title   = (string) ( $preview['title'] ?? '' );

	global $wp_query, $post;
	if ( isset( $wp_query->posts ) && is_array( $wp_query->posts ) ) {
		foreach ( $wp_query->posts as $candidate ) {
			if ( $candidate instanceof WP_Post && (int) $candidate->ID === $post_id ) {
				$candidate->post_content = $content;
				if ( '' !== $title ) {
					$candidate->post_title = $title;
				}
			}
		}
	}
	if ( $post instanceof WP_Post && (int) $post->ID === $post_id ) {
		$post->post_content = $content;
		if ( '' !== $title ) {
			$post->post_title = $title;
		}
	}

	herd_editor_live_preview_state(
		array(
			'post_id'       => $post_id,
			'title'         => $title,
			'content'       => $content,
			'client_ids'    => is_array( $preview['client_ids'] ?? null ) ? $preview['client_ids'] : array(),
			'in_content'    => false,
			'content_depth' => 0,
			'depth'         => 0,
			'top_index'     => 0,
		)
	);

	add_filter( 'the_title', 'herd_editor_live_preview_filter_title', 10, 2 );
	add_filter( 'the_content', 'herd_editor_live_preview_begin_content', 8 );
	add_filter( 'the_content', 'herd_editor_live_preview_end_content', 10 );
	add_filter( 'render_block_data', 'herd_editor_live_preview_track_block_open', 10, 1 );
	add_filter( 'render_block', 'herd_editor_live_preview_annotate_block', 99, 2 );
	add_action( 'wp_footer', 'herd_editor_live_preview_bridge_markup', 999 );
}
add_action( 'template_redirect', 'herd_editor_boot_page_preview', 1 );

/**
 * Fallback full-page preview frame for post types without a front-end URL.
 *
 * @return void
 */
function herd_editor_ajax_page_preview_frame() {
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- verified against user-bound transient below.
	$token   = isset( $_GET['token'] ) ? sanitize_text_field( wp_unslash( $_GET['token'] ) ) : '';
	$preview = $token ? get_transient( 'herd_page_preview_' . $token ) : false;
	if (
		! is_user_logged_in()
		|| ! is_array( $preview )
		|| (int) ( $preview['user'] ?? 0 ) !== get_current_user_id()
		|| ! current_user_can( 'edit_post', (int) ( $preview['post'] ?? 0 ) )
	) {
		wp_die( esc_html__( 'This live preview has expired.', 'herd-editor' ), 403 );
	}

	set_transient( 'herd_page_preview_' . $token, $preview, 15 * MINUTE_IN_SECONDS );
	nocache_headers();
	send_frame_options_header();
	header( 'Content-Type: text/html; charset=' . get_option( 'blog_charset' ) );

	$post_id    = (int) $preview['post'];
	$content    = (string) ( $preview['content'] ?? '' );
	$title      = (string) ( $preview['title'] ?? '' );
	$client_ids = is_array( $preview['client_ids'] ?? null ) ? $preview['client_ids'] : array();

	herd_editor_live_preview_state(
		array(
			'post_id'       => $post_id,
			'title'         => $title,
			'content'       => $content,
			'client_ids'    => $client_ids,
			'in_content'    => true,
			'content_depth' => 1,
			'depth'         => 0,
			'top_index'     => 0,
		)
	);
	add_filter( 'render_block_data', 'herd_editor_live_preview_track_block_open', 10, 1 );
	add_filter( 'render_block', 'herd_editor_live_preview_annotate_block', 99, 2 );

	$herd_styles   = '';
	$herd_rendered = '';
	$herd_buffered = false;
	try {
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- core front-end asset hook.
		do_action( 'wp_enqueue_scripts' );
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- core block asset hook.
		do_action( 'enqueue_block_assets' );
		$herd_rendered = do_blocks( $content );
		ob_start();
		$herd_buffered = true;
		wp_print_styles();
		$herd_styles   = ob_get_clean();
		$herd_buffered = false;
	} catch ( Throwable $herd_error ) {
		if ( $herd_buffered ) {
			ob_end_clean();
		}
		$herd_styles = '';
		if ( '' === $herd_rendered ) {
			$herd_rendered = do_blocks( $content );
		}
	}

	echo '<!doctype html><html ' . get_language_attributes() . '><head><meta charset="' . esc_attr( (string) get_option( 'blog_charset' ) ) . '">'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- core-built attribute string.
	echo '<meta name="viewport" content="width=device-width, initial-scale=1">';
	echo $herd_styles; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- style registry output.
	echo '<style>html,body{margin:0;padding:0;width:100%;overflow-x:hidden}body>*{box-sizing:border-box;max-width:100%}img,svg,video,iframe{max-width:100%;height:auto}</style></head><body>';
	if ( '' !== $title ) {
		echo '<header style="padding:16px 20px;border-bottom:1px solid #dcdcde;"><h1 style="margin:0;font-size:24px;">' . esc_html( $title ) . '</h1></header>';
	}
	echo '<main>' . $herd_rendered . '</main>'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- rendered block markup.
	herd_editor_live_preview_bridge_markup();
	echo '</body></html>';
	exit;
}
add_action( 'wp_ajax_herd_editor_page_preview_frame', 'herd_editor_ajax_page_preview_frame' );
