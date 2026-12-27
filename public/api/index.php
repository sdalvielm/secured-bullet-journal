<?php
/**
 * Secure Todo – zero-knowledge storage API.
 *
 * Stores one JSON file per vault containing ONLY:
 *   salt, iter (public KDF params), authHash (sha256 of a password-derived token),
 *   revision (integer), blob (AES-GCM ciphertext envelope produced in the browser).
 * The server can never decrypt the blob and never learns the vault name or password.
 *
 * Routes (query string ?a=<action>&v=<64-hex vault id>):
 *   GET  params  – KDF params (fake but stable for unknown vaults → no existence oracle)
 *   POST create  – {salt, iter, authHash, blob}
 *   GET  head    – {revision}                          [X-Vault-Token]
 *   GET  load    – {revision, blob}                    [X-Vault-Token]
 *   POST save    – {baseRevision, blob, newSalt?, newIter?, newAuthHash?}  [X-Vault-Token]
 *   POST delete  –                                     [X-Vault-Token]
 * Only GET/POST are used because many shared hosts' WAFs block PUT/DELETE, and a custom
 * header is used for the token because CGI/FastCGI setups often strip "Authorization".
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

function respond(int $status, array $body): never
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $code): never
{
    respond($status, ['error' => $code]);
}

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    fail(500, 'not_configured');
}
$cfg = array_merge([
    'data_dir' => __DIR__ . '/../data',
    'server_secret' => '',
    'allow_create' => true,
    'max_blob_bytes' => 5 * 1024 * 1024,
    'default_iter' => 600000,
    'auth_fail_limit' => 10,
    'auth_fail_window' => 900,
    'create_limit' => 10,
    'create_window' => 3600,
], require $configFile);

if (strlen((string)$cfg['server_secret']) < 32) {
    fail(500, 'server_secret_not_set');
}

$dataDir = rtrim((string)$cfg['data_dir'], '/\\');
if (!is_dir($dataDir) && !@mkdir($dataDir, 0700, true)) {
    fail(500, 'data_dir_unwritable');
}

$action = (string)($_GET['a'] ?? '');
$vault = (string)($_GET['v'] ?? '');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if (!preg_match('/^[0-9a-f]{64}$/', $vault)) {
    fail(400, 'bad_vault_id');
}
$vaultFile = $dataDir . '/' . $vault . '.json';

// ---------------------------------------------------------------- helpers

function client_ip(): string
{
    return (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
}

/** Simple fixed-window counter stored in a small file per (bucket, ip). */
function rate_counter(string $dataDir, string $bucket, int $window, bool $increment): int
{
    $dir = $dataDir . '/_rl';
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $file = $dir . '/' . hash('sha256', $bucket . '|' . client_ip()) . '.json';
    $fh = @fopen($file, 'c+');
    if (!$fh) {
        return 0;
    }
    flock($fh, LOCK_EX);
    $raw = stream_get_contents($fh);
    $state = json_decode($raw ?: '', true);
    $now = time();
    if (!is_array($state) || ($now - (int)($state['start'] ?? 0)) > $window) {
        $state = ['start' => $now, 'count' => 0];
    }
    if ($increment) {
        $state['count']++;
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, json_encode($state));
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    return (int)$state['count'];
}

function read_json_body(int $maxBytes): array
{
    $len = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($len > $maxBytes + 4096) {
        fail(413, 'too_large');
    }
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 4097);
    if ($raw === false || strlen($raw) > $maxBytes + 4096) {
        fail(413, 'too_large');
    }
    $body = json_decode($raw, true);
    if (!is_array($body)) {
        fail(400, 'bad_json');
    }
    return $body;
}

function valid_salt($s): bool
{
    if (!is_string($s) || strlen($s) > 64) return false;
    $bin = base64_decode($s, true);
    return $bin !== false && strlen($bin) >= 16;
}

function valid_iter($i): bool
{
    return is_int($i) && $i >= 100000 && $i <= 10000000;
}

function valid_hash($h): bool
{
    return is_string($h) && preg_match('/^[0-9a-f]{64}$/', $h) === 1;
}

function valid_blob($b, int $max): bool
{
    return is_string($b) && $b !== '' && strlen($b) <= $max;
}

function load_vault(string $file): ?array
{
    if (!is_file($file)) return null;
    $data = json_decode((string)file_get_contents($file), true);
    return is_array($data) ? $data : null;
}

function write_atomic(string $file, array $data): void
{
    $tmp = $file . '.' . bin2hex(random_bytes(6)) . '.tmp';
    if (file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES), LOCK_EX) === false) {
        fail(500, 'write_failed');
    }
    @chmod($tmp, 0600);
    if (!rename($tmp, $file)) {
        @unlink($tmp);
        fail(500, 'write_failed');
    }
}

/** Exclusive lock for read-modify-write on one vault. */
function with_lock(string $vaultFile, callable $fn)
{
    $fh = fopen($vaultFile . '.lock', 'c');
    if (!$fh) fail(500, 'lock_failed');
    flock($fh, LOCK_EX);
    try {
        return $fn();
    } finally {
        flock($fh, LOCK_UN);
        fclose($fh);
    }
}

/** Verifies X-Vault-Token against the stored hash; rate-limits failures per IP. */
function require_auth(array $cfg, string $dataDir, ?array $vaultData): void
{
    if (rate_counter($dataDir, 'auth', (int)$cfg['auth_fail_window'], false) >= (int)$cfg['auth_fail_limit']) {
        fail(429, 'too_many_attempts');
    }
    $token = (string)($_SERVER['HTTP_X_VAULT_TOKEN'] ?? '');
    $ok = $vaultData !== null
        && $token !== ''
        && strlen($token) <= 128
        && hash_equals((string)$vaultData['authHash'], hash('sha256', $token));
    if (!$ok) {
        rate_counter($dataDir, 'auth', (int)$cfg['auth_fail_window'], true);
        // Same response for "no such vault" and "wrong password".
        fail(401, 'unauthorized');
    }
}

// ---------------------------------------------------------------- routes

switch ("$method $action") {
    case 'GET params':
        $v = load_vault($vaultFile);
        if ($v) {
            respond(200, ['salt' => $v['salt'], 'iter' => $v['iter']]);
        }
        // Deterministic decoy so the response does not reveal whether the vault exists.
        $fake = substr(hash_hmac('sha256', 'salt|' . $vault, (string)$cfg['server_secret'], true), 0, 16);
        respond(200, ['salt' => base64_encode($fake), 'iter' => (int)$cfg['default_iter']]);

    case 'POST create':
        if (!$cfg['allow_create']) fail(403, 'create_disabled');
        if (rate_counter($dataDir, 'create', (int)$cfg['create_window'], true) > (int)$cfg['create_limit']) {
            fail(429, 'too_many_attempts');
        }
        $b = read_json_body((int)$cfg['max_blob_bytes']);
        if (!valid_salt($b['salt'] ?? null) || !valid_iter($b['iter'] ?? null)
            || !valid_hash($b['authHash'] ?? null) || !valid_blob($b['blob'] ?? null, (int)$cfg['max_blob_bytes'])) {
            fail(400, 'bad_request');
        }
        with_lock($vaultFile, function () use ($vaultFile, $b) {
            if (is_file($vaultFile)) fail(409, 'exists');
            write_atomic($vaultFile, [
                'salt' => $b['salt'],
                'iter' => $b['iter'],
                'authHash' => $b['authHash'],
                'revision' => 1,
                'blob' => $b['blob'],
                'updatedAt' => time(),
            ]);
        });
        respond(201, ['revision' => 1]);

    case 'GET head':
        $v = load_vault($vaultFile);
        require_auth($cfg, $dataDir, $v);
        respond(200, ['revision' => (int)$v['revision']]);

    case 'GET load':
        $v = load_vault($vaultFile);
        require_auth($cfg, $dataDir, $v);
        respond(200, ['revision' => (int)$v['revision'], 'blob' => $v['blob']]);

    case 'POST save':
        $b = read_json_body((int)$cfg['max_blob_bytes']);
        if (!is_int($b['baseRevision'] ?? null) || !valid_blob($b['blob'] ?? null, (int)$cfg['max_blob_bytes'])) {
            fail(400, 'bad_request');
        }
        $changingPassword = isset($b['newAuthHash']);
        if ($changingPassword && (!valid_hash($b['newAuthHash']) || !valid_salt($b['newSalt'] ?? null)
                || !valid_iter($b['newIter'] ?? null))) {
            fail(400, 'bad_request');
        }
        $rev = with_lock($vaultFile, function () use ($vaultFile, $b, $cfg, $dataDir, $changingPassword) {
            $v = load_vault($vaultFile);
            require_auth($cfg, $dataDir, $v);
            if ((int)$v['revision'] !== $b['baseRevision']) {
                respond(409, ['error' => 'conflict', 'revision' => (int)$v['revision']]);
            }
            $v['revision'] = (int)$v['revision'] + 1;
            $v['blob'] = $b['blob'];
            $v['updatedAt'] = time();
            if ($changingPassword) {
                $v['salt'] = $b['newSalt'];
                $v['iter'] = $b['newIter'];
                $v['authHash'] = $b['newAuthHash'];
            }
            write_atomic($vaultFile, $v);
            return $v['revision'];
        });
        respond(200, ['revision' => $rev]);

    case 'POST delete':
        with_lock($vaultFile, function () use ($vaultFile, $cfg, $dataDir) {
            $v = load_vault($vaultFile);
            require_auth($cfg, $dataDir, $v);
            @unlink($vaultFile);
        });
        @unlink($vaultFile . '.lock');
        respond(200, ['deleted' => true]);

    default:
        fail(404, 'unknown_action');
}
