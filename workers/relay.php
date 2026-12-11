<?php
/**
 * The same relay as telegram-relay.js, for her cPanel instead of Cloudflare.
 *
 * Use whichever is less trouble. This one needs no new account — the hosting
 * is already paid for and already serves HTTPS with a real certificate — but
 * it depends on Telegram's servers being able to reach an Iranian host, which
 * is worth testing before relying on it. getWebhookInfo will say.
 *
 * Deliberately stupid: check the request really came from Telegram, poke
 * GitHub, return. Parsing and publishing stay in the repository.
 *
 * Install: upload as relay.php to the panel.charsoo-mag.ir document root, and
 * put the three values in relay-config.php beside it:
 *
 *   <?php return [
 *     'secret' => '...',                 // same string given to setWebhook
 *     'token'  => 'github_pat_...',      // fine-grained, Contents: read+write
 *     'repo'   => 'rezaska/charsoopub',
 *   ];
 *
 * Keep the config in its own file so this one can be read by anyone without
 * giving anything away.
 */

// Always 200, whatever happens below. A non-2xx makes Telegram redeliver the
// same update for hours.
register_shutdown_function(function () { http_response_code(200); });

$config = @include __DIR__ . '/relay-config.php';
if (!is_array($config)) { exit; }

// Telegram echoes this header on every call. The URL is guessable; the secret
// is not.
$sent = $_SERVER['HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN'] ?? '';
if (!hash_equals((string) $config['secret'], (string) $sent)) {
    http_response_code(403);
    exit;
}

$update = json_decode(file_get_contents('php://input'), true);
if (!is_array($update)) { exit; }

$event = null;
$payload = new stdClass();

if (isset($update['callback_query'])) {
    // A tap must travel whole: a live webhook disables getUpdates, so it
    // cannot be fetched afterwards. If this is lost, it is lost.
    $q = $update['callback_query'];
    $event = 'telegram-tap';
    $payload = ['tap' => json_encode([
        'tapId'     => $q['id'] ?? null,
        'data'      => $q['data'] ?? null,
        'messageId' => $q['message']['message_id'] ?? null,
        'chatId'    => $q['message']['chat']['id'] ?? null,
        'hasPhoto'  => isset($q['message']['photo']),
    ], JSON_UNESCAPED_UNICODE)];
} elseif (isset($update['channel_post']) || isset($update['edited_channel_post'])) {
    // Nothing to forward: the workflow reads the channel's public page, which
    // also gives it the cover as a URL rather than a file id.
    $event = 'telegram-post';
}

if ($event === null) { exit; }

$ch = curl_init("https://api.github.com/repos/{$config['repo']}/dispatches");
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 10,
    CURLOPT_HTTPHEADER     => [
        'Authorization: Bearer ' . $config['token'],
        'Accept: application/vnd.github+json',
        'Content-Type: application/json',
        'User-Agent: charsoo-telegram-relay',
    ],
    CURLOPT_POSTFIELDS => json_encode(
        ['event_type' => $event, 'client_payload' => $payload],
        JSON_UNESCAPED_UNICODE
    ),
]);
curl_exec($ch);
curl_close($ch);
