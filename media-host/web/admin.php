<?php
// Housekeeping requests from the cci.vegas Worker (server to server; never a browser). The
// request body is a token signed by the Worker, saying what to do:
//
//   stat        {names}                         which files exist, and their sizes
//   trash       {items: [{name, meta}]}         move files to the trash, each with a note
//                                               (meta) to restore it by
//   list-trash                                  what's in the trash
//   restore     {name}                          move a file back out of the trash
//   purge       {trashSeconds, partialSeconds}  empty old trash and abandoned uploads
declare(strict_types=1);

require dirname(__DIR__) . '/cci-media/lib.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'Method not allowed');
}
$request = verify_token((string) file_get_contents('php://input', false, null, 0, 256 * 1024), 'admin');

/** A trash note's details as a JSON object (an empty PHP array would encode as []). */
function note_meta(mixed $note): ?object
{
    return is_array($note) && is_array($note['meta'] ?? null) ? (object) $note['meta'] : null;
}

function list_of(mixed $value, int $max): array
{
    if (!is_array($value) || !array_is_list($value) || count($value) > $max) {
        fail(400, 'Invalid request');
    }
    return $value;
}

switch ($request['op'] ?? null) {
    case 'stat':
        $files = [];
        foreach (list_of($request['names'] ?? null, 100) as $name) {
            $path = file_path(valid_name($name));
            $files[$name] = is_file($path) ? ['bytes' => filesize($path)] : null;
        }
        respond(200, ['files' => (object) $files]);

    case 'trash':
        $trashed = [];
        $missing = [];
        foreach (list_of($request['items'] ?? null, 100) as $item) {
            $name = valid_name(is_array($item) ? ($item['name'] ?? null) : null);
            $meta = is_array($item['meta'] ?? null) ? (object) $item['meta'] : null;
            if (is_file(partial_path($name))) {
                unlink(partial_path($name));
            }
            if (!is_file(file_path($name))) {
                $missing[] = $name;
                continue;
            }
            $to = trash_path($name);
            if (!rename(file_path($name), $to)) {
                fail(500, 'Storage unavailable');
            }
            touch($to); // the 7-day trash clock starts now
            $note = ['trashedAt' => gmdate('Y-m-d\TH:i:s\Z'), 'meta' => $meta];
            file_put_contents("$to.json", json_encode($note, JSON_UNESCAPED_SLASHES));
            $trashed[] = $name;
        }
        respond(200, ['trashed' => $trashed, 'missing' => $missing]);

    case 'list-trash':
        $items = [];
        foreach (entries(storage_dir('trash_dir'), NAME_PATTERN) as $name) {
            $path = trash_path($name);
            $note = json_decode((string) @file_get_contents("$path.json"), true);
            $items[] = [
                'name' => $name,
                'bytes' => filesize($path),
                'trashedAt' => $note['trashedAt'] ?? gmdate('Y-m-d\TH:i:s\Z', filemtime($path)),
                'meta' => note_meta($note),
            ];
        }
        respond(200, ['items' => $items]);

    case 'restore':
        $name = valid_name($request['name'] ?? null);
        $from = trash_path($name);
        if (!is_file($from)) {
            fail(404, 'Not in the trash');
        }
        if (is_file(file_path($name))) {
            fail(409, 'Already restored');
        }
        $note = json_decode((string) @file_get_contents("$from.json"), true);
        if (!rename($from, file_path($name))) {
            fail(500, 'Storage unavailable');
        }
        if (is_file("$from.json")) {
            unlink("$from.json");
        }
        respond(200, ['name' => $name, 'meta' => note_meta($note)]);

    case 'purge':
        $trashSeconds = $request['trashSeconds'] ?? null;
        $partialSeconds = $request['partialSeconds'] ?? null;
        // Never purge anything younger than an hour, whatever the request says.
        if (!is_int($trashSeconds) || !is_int($partialSeconds) || min($trashSeconds, $partialSeconds) < 3600) {
            fail(400, 'Invalid request');
        }
        $now = time();
        $trashPurged = 0;
        foreach (entries(storage_dir('trash_dir'), NAME_PATTERN) as $name) {
            $path = trash_path($name);
            if ($now - filemtime($path) >= $trashSeconds) {
                unlink($path);
                if (is_file("$path.json")) {
                    unlink("$path.json");
                }
                $trashPurged++;
            }
        }
        $partialsPurged = 0;
        $partialDir = storage_dir('partial_dir');
        foreach (entries($partialDir, '/^[A-Za-z0-9_-]{22}\.(jpg|mp4|mov)\.part$/') as $entry) {
            if ($now - filemtime("$partialDir/$entry") >= $partialSeconds) {
                unlink("$partialDir/$entry");
                $partialsPurged++;
            }
        }
        respond(200, ['trashPurged' => $trashPurged, 'partialsPurged' => $partialsPurged]);

    default:
        fail(400, 'Unknown operation');
}
