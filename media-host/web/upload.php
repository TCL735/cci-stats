<?php
// Receives one photo or video from the cci.vegas admin portal, in pieces, straight from the
// browser. Every request carries a ticket signed by the cci.vegas Worker (header
// X-CCI-Token) that names the file and its exact size; nothing else is accepted.
//
//   GET                         how much has arrived, to resume after a dropped connection
//   POST ?offset=N  (raw body)  the next piece, which must start exactly where the last ended
//
// Both answer {"received": bytes so far, "complete": true once the whole file is here}. When
// the last piece lands, the file is checked (is it really a JPEG, MP4 or QuickTime file) and
// moved to files/, where it is served.
// (Never write a question mark followed by ">" in this file, even in a comment: PHP reads it
// as the end of the code and sends the rest to the browser as text.)
declare(strict_types=1);

require dirname(__DIR__) . '/cci-media/lib.php';

allow_cors();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$ticket = verify_token($_SERVER['HTTP_X_CCI_TOKEN'] ?? '', 'upload');
$name = valid_name($ticket['name'] ?? null);
$bytes = $ticket['bytes'] ?? null;
if (!is_int($bytes) || $bytes <= 0) {
    fail(400, 'Invalid ticket');
}
$final = file_path($name);
$partial = partial_path($name);

if (is_file($final)) {
    respond($method === 'POST' ? 409 : 200, ['received' => filesize($final), 'complete' => true]);
}
if ($method === 'GET') {
    respond(200, ['received' => is_file($partial) ? filesize($partial) : 0, 'complete' => false]);
}
if ($method !== 'POST') {
    fail(405, 'Method not allowed');
}

$offset = filter_var($_GET['offset'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 0]]);
if ($offset === false) {
    fail(400, 'Missing offset');
}

// One writer at a time per file. The lock is released when the script ends.
$out = fopen($partial, 'c+b');
if ($out === false || !flock($out, LOCK_EX)) {
    fail(500, 'Storage unavailable');
}
$received = fstat($out)['size'];
if ($received > $bytes) {
    ftruncate($out, 0);
    fail(409, 'Upload was corrupt; start again', ['received' => 0, 'complete' => false]);
}
if ($offset !== $received) {
    fail(409, 'Wrong offset', ['received' => $received, 'complete' => false]);
}

fseek($out, $received);
$allowed = min(MAX_CHUNK_BYTES, $bytes - $received);
$in = fopen('php://input', 'rb');
$copied = $in === false ? false : stream_copy_to_stream($in, $out, $allowed + 1);
if ($copied === false) {
    ftruncate($out, $received);
    fail(500, 'Upload failed', ['received' => $received, 'complete' => false]);
}
if ($copied > $allowed) {
    ftruncate($out, $received);
    fail(413, 'Too much data', ['received' => $received, 'complete' => false]);
}
fflush($out);
$received += $copied;
if ($received < $bytes) {
    respond(200, ['received' => $received, 'complete' => false]);
}

if (!looks_like($partial, pathinfo($name, PATHINFO_EXTENSION))) {
    ftruncate($out, 0);
    unlink($partial);
    fail(415, 'Not a valid photo or video', ['received' => 0, 'complete' => false]);
}
if (!rename($partial, $final)) {
    fail(500, 'Storage unavailable');
}
chmod($final, 0644);
respond(200, ['received' => $received, 'complete' => true]);
