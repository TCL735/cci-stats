<?php
// Copy to config.php (same folder, ~/cci-media, outside the web root) and fill in.
return [
    // The public half of the Worker's MEDIA_SIGNING_KEY (`npm run media:key -- --put` prints
    // it). Not a secret: it can only check tokens, not make them.
    'public_key' => 'PASTE_PUBLIC_KEY_HERE',

    // Finished files: the web root's files/ folder, served at https://media.cci.vegas/files/.
    'files_dir' => dirname(__DIR__) . '/media.cci.vegas/files',

    // Uploads still arriving, and the trash (kept 7 days). Outside the web root: never served.
    'partial_dir' => __DIR__ . '/partial',
    'trash_dir' => __DIR__ . '/trash',

    // Pages allowed to upload from a browser.
    'allowed_origins' => ['https://cci.vegas'],
];
