<?php
// Copy this file to config.php (same folder) and edit it.
// config.php is blocked from web access by .htaccess, but keep it out of version control.
return [
    // Where vault files are stored. BEST: a folder OUTSIDE public_html, e.g.
    //   '/home/<cpanel-user>/secure-todo-data'
    // Fallback: the bundled ../data folder (denied by its own .htaccess).
    'data_dir' => __DIR__ . '/../data',

    // REQUIRED: a long random string (at least 32 chars). Generate one with e.g.
    //   php -r "echo bin2hex(random_bytes(32));"
    // Used only to generate decoy salts for unknown vault IDs.
    'server_secret' => 'CHANGE_ME_TO_A_LONG_RANDOM_STRING',

    // Set to false after creating your vault(s) to stop strangers creating new ones.
    'allow_create' => true,

    // Maximum encrypted document size (bytes).
    'max_blob_bytes' => 5 * 1024 * 1024,

    // Failed-auth rate limit per IP: N failures per window (seconds) → HTTP 429.
    'auth_fail_limit' => 10,
    'auth_fail_window' => 900,

    // Vault creation limit per IP.
    'create_limit' => 10,
    'create_window' => 3600,
];
