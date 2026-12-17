<?php
// Shared code for upload.php and admin.php. On the server this folder (~/cci-media) sits
// next to the web root (~/media.cci.vegas), never inside it, together with config.php and
// the partial/ and trash/ folders. See media-host/README.md.
declare(strict_types=1);

/** The only file names ever accepted: a random id plus one of three extensions. */
const NAME_PATTERN = '/^[A-Za-z0-9_-]{22}\.(jpg|mp4|mov)$/';
/** The site sends 4 MB pieces; anything bigger in one request is refused. */
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

function config(): array
{
    static $config = null;
    if ($config === null) {
        $config = require __DIR__ . '/config.php';
    }
    return $config;
}

function respond(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($body, JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $message, array $extra = []): never
{
    respond($status, ['error' => $message] + $extra);
}

function b64url_decode(string $text): string|false
{
    if (!preg_match('/^[A-Za-z0-9_-]*$/', $text)) {
        return false;
    }
    $padded = strtr($text, '-_', '+/') . str_repeat('=', (4 - strlen($text) % 4) % 4);
    return base64_decode($padded, true);
}

/**
 * Checks a token signed by the cci.vegas Worker (worker/media/token.ts) and returns its
 * payload, or stops with 401. Format: base64url(JSON) "." base64url(Ed25519 signature of
 * the first part). Only the public key is here, so this server can check tokens but can't
 * make them.
 */
function verify_token(string $token, string $act): array
{
    $parts = explode('.', trim($token));
    if (count($parts) !== 2) {
        fail(401, 'Invalid token');
    }
    [$encoded, $encodedSignature] = $parts;
    $signature = b64url_decode($encodedSignature);
    $publicKey = base64_decode((string) config()['public_key'], true);
    if (
        $signature === false || strlen($signature) !== SODIUM_CRYPTO_SIGN_BYTES
        || $publicKey === false || strlen($publicKey) !== SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES
        || !sodium_crypto_sign_verify_detached($signature, $encoded, $publicKey)
    ) {
        fail(401, 'Invalid token');
    }
    $json = b64url_decode($encoded);
    $payload = $json === false ? null : json_decode($json, true);
    if (!is_array($payload) || ($payload['v'] ?? null) !== 1 || ($payload['act'] ?? null) !== $act) {
        fail(401, 'Invalid token');
    }
    if (!is_int($payload['exp'] ?? null) || $payload['exp'] < time()) {
        fail(401, 'Token expired');
    }
    return $payload;
}

function valid_name(mixed $name): string
{
    if (!is_string($name) || !preg_match(NAME_PATTERN, $name)) {
        fail(400, 'Invalid file name');
    }
    return $name;
}

function storage_dir(string $key): string
{
    $dir = rtrim((string) config()[$key], '/');
    if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
        fail(500, 'Storage unavailable');
    }
    return $dir;
}

/** Finished files, served at https://media.cci.vegas/files/<name>. */
function file_path(string $name): string
{
    return storage_dir('files_dir') . '/' . $name;
}

/** An upload still arriving. Never served. */
function partial_path(string $name): string
{
    return storage_dir('partial_dir') . '/' . $name . '.part';
}

/** Deleted files, kept 7 days so a mistake can be undone. Never served. */
function trash_path(string $name): string
{
    return storage_dir('trash_dir') . '/' . $name;
}

/** Does the start of the file match what its extension promises? */
function looks_like(string $path, string $ext): bool
{
    $head = file_get_contents($path, false, null, 0, 12);
    if ($head === false || strlen($head) < 12) {
        return false;
    }
    if ($ext === 'jpg') {
        return str_starts_with($head, "\xFF\xD8\xFF");
    }
    $box = substr($head, 4, 4); // MP4 and QuickTime files are a series of typed "boxes"
    if ($ext === 'mp4') {
        return $box === 'ftyp';
    }
    return in_array($box, ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'], true);
}

/** Lets the cci.vegas pages (and only them) upload from the browser. */
function allow_cors(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    header('Vary: Origin');
    if (in_array($origin, config()['allowed_origins'], true)) {
        header("Access-Control-Allow-Origin: $origin");
        header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, X-CCI-Token');
        header('Access-Control-Max-Age: 86400');
    }
}

/** The names in a folder that look like ours (anything else is left alone). */
function entries(string $dir, string $pattern): array
{
    return array_values(array_filter(scandir($dir) ?: [], fn ($entry) => preg_match($pattern, $entry) === 1));
}
