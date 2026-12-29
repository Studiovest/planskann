<?php
// Shared helpers. Runs on plain web hosting: PHP 8.0 or newer with MariaDB (SQLite for tests).
declare(strict_types=1);

final class ApiError extends RuntimeException {
  public function __construct(public int $status, string $message, public array $extra = []) { parent::__construct($message); }
}
/** Holds the database password when it was entered on the setup page instead of in config.php. */
function secret_file(): string { return getenv('PLANSKANN_SECRET') ?: __DIR__ . '/secret.php'; }
function save_secret(array $v): void {
  $f = secret_file(); $t = $f . '.' . bin2hex(random_bytes(4)) . '.php';
  if (file_put_contents($t, '<?php return ' . var_export($v, true) . ";\n") === false || !chmod($t, 0600) || !rename($t, $f)) throw new RuntimeException('Kan ikke lagre oppsettet');
  if (function_exists('opcache_invalidate')) @opcache_invalidate($f, true);
}
/** Limits guessing before there is a database to count in. */
function file_limit(string $name, int $max): void {
  $h = fopen(data_dir() . "/$name.json", 'c+'); flock($h, LOCK_EX); $t = array_values(array_filter((array)json_decode((string)stream_get_contents($h), true), fn($x) => $x > time() - 900)); $t[] = time();
  ftruncate($h, 0); rewind($h); fwrite($h, json_encode($t)); fclose($h); if (count($t) > $max) throw new ApiError(429, 'For mange forsøk. Vent et kvarter.');
}
function cfg(string $k, mixed $default = null): mixed {
  static $c = null;
  if ($c === null) { $f = getenv('PLANSKANN_CONFIG') ?: __DIR__ . '/config.php'; $c = is_file($f) ? (array)(require $f) : []; if (is_file(secret_file())) $c += (array)(require secret_file()); }
  $v = $c[$k] ?? getenv('PLANSKANN_' . $k);
  return $v === false || $v === null || $v === '' ? $default : $v;
}
function json(mixed $v): string { return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR); }
function now(): string { return gmdate('Y-m-d\TH:i:s\Z'); }
function sha(string $s): string { return hash('sha256', $s); }
function uuid(): string { $b = random_bytes(16); $b[6] = chr(ord($b[6]) & 15 | 64); $b[8] = chr(ord($b[8]) & 63 | 128); return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4)); }
function token(int $bytes = 24): string { return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '='); }
function cut(mixed $s, int $n): string { return mb_substr(is_scalar($s) ? (string)$s : '', 0, $n); }
function data_dir(): string {
  $d = rtrim((string)cfg('DATA_DIR', __DIR__ . '/data'), '/');
  if (!is_dir("$d/files") && !mkdir("$d/files", 0700, true) && !is_dir("$d/files")) throw new RuntimeException('Kan ikke lage datamappen');
  if (!is_file("$d/.htaccess")) file_put_contents("$d/.htaccess", "Require all denied\n");
  return $d;
}
function is_private_ip(string $a): bool {
  if (stripos($a, '::ffff:') === 0) $a = substr($a, 7);
  if (preg_match('/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./', $a)) return true;
  return filter_var($a, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false;
}
/** Webhooks may only reach public addresses, never the host's own network. The checked address is the one used. */
function public_post(string $url, string $body, array $headers, int $timeout = 10): array {
  $p = parse_url($url); $host = trim((string)($p['host'] ?? ''), '[]'); $port = (int)($p['port'] ?? 443);
  if (($p['scheme'] ?? '') !== 'https' || $host === '') return ['sent' => false, 'error' => 'Ugyldig adresse'];
  $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : array_merge(array_column(@dns_get_record($host, DNS_A) ?: [], 'ip'), array_column(@dns_get_record($host, DNS_AAAA) ?: [], 'ipv6'));
  if (!$ips || array_filter($ips, 'is_private_ip')) return ['sent' => false, 'error' => 'Portalen svarte ikke'];
  $c = curl_init($url);
  curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => min(5, $timeout), CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_PROXY => '',
    CURLOPT_RESOLVE => ["$host:$port:" . implode(',', array_map(fn($i) => str_contains($i, ':') ? "[$i]" : $i, $ips))]]);
  $r = curl_exec($c); $code = (int)curl_getinfo($c, CURLINFO_HTTP_CODE);
  if ($r === false) return ['sent' => false, 'error' => 'Portalen svarte ikke'];
  return $code >= 200 && $code < 300 ? ['sent' => true, 'status' => $code] : ['sent' => false, 'status' => $code, 'error' => "Portalen svarte $code"];
}

function base_url(): string { return rtrim((string)cfg('BASE_URL', (https() ? 'https://' : 'http://') . ($_SERVER['HTTP_HOST'] ?? 'localhost')), '/'); }
function https(): bool { return str_starts_with((string)cfg('BASE_URL', ''), 'https://') || ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https'; }
/** Opens the iPhone app on this project. Portals can show it as a button or a QR code. */
function scan_link(string $project): string { return 'planskann://scan?host=' . rawurlencode((string)parse_url(base_url(), PHP_URL_HOST) . (($port = parse_url(base_url(), PHP_URL_PORT)) ? ":$port" : '')) . '&project=' . rawurlencode($project); }
/** Tells the company's own portal what happened. Signed, so the portal can check the sender. Never blocks the work for long. */
function notify(array $org, array $p, string $event, array $extra = [], int $timeout = 5): array {
  if (!$org['webhook']) return ['sent' => false];
  $body = json(['event' => $event, 'project' => ['id' => $p['id'], 'ref' => $p['ref'], 'address' => $p['address'], 'status' => $p['status'], 'style' => $p['style'], 'rev' => (int)$p['rev'], 'scan_link' => scan_link($p['id'])]] + $extra);
  return public_post($org['webhook'], $body, ['Content-Type: application/json', 'X-Planskann-Event: ' . $event, 'X-Planskann-Signature: sha256=' . hash_hmac('sha256', $body, $org['secret'])], $timeout);
}
