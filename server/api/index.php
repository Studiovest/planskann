<?php
// The API, version 1. See docs/PORTAL-API.md.
declare(strict_types=1);
require __DIR__ . '/lib.php'; require __DIR__ . '/store.php';

const MIMES = ['image/jpeg', 'application/pdf', 'image/svg+xml', 'application/json'];

function out(mixed $d, int $code = 200): void {
  http_response_code($code); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
  echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR); exit;
}
function ok(): void { out(['ok' => true]); }
/** Reads the request, at most $max bytes. */
function raw(int $max): string { $s = stream_get_contents(fopen('php://input', 'rb'), $max + 1); if (strlen($s) > $max) throw new ApiError(413, 'For stor fil'); return $s; }
/** Objects stay objects, so empty ones are not turned into lists when they are saved again. */
function input(int $max = 12_000_000): stdClass { $v = json_decode(raw($max)); if (!$v instanceof stdClass) throw new ApiError(400, 'Ugyldig JSON'); return $v; }
function upload(int $max): string {
  $tmp = tempnam(data_dir(), 'tmp-'); $o = fopen($tmp, 'wb'); $n = stream_copy_to_stream(fopen('php://input', 'rb'), $o, $max + 1); fclose($o);
  if ($n > $max) { unlink($tmp); throw new ApiError(413, 'For stor fil'); } return $tmp;
}
function json(mixed $v): string { return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR); }
function https(): bool { return str_starts_with((string)cfg('BASE_URL', ''), 'https://') || ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https'; }
function session_cookie(string $t): void { setcookie('ps', $t, ['expires' => $t === '' ? 1 : time() + 30 * 86400, 'path' => '/', 'secure' => https(), 'httponly' => true, 'samesite' => 'Strict']); }
function numbers(array $p): array { foreach (['rev', 'scan_new', 'needs_draw', 'warnings', 'has_plan'] as $k) if (isset($p[$k])) $p[$k] = (int)$p[$k]; return $p; }
function view(array $p, bool $scan = false): array {
  $p['plan'] = $p['plan'] ? json_decode($p['plan']) : null; if ($scan && $p['needs_draw']) $p['scan'] = json_decode((string)$p['scan']); else unset($p['scan']);
  unset($p['org'], $p['edited']); return numbers($p);
}
function has_rooms(mixed $scan): bool { if (!is_array($scan->floors ?? null)) return false; foreach ($scan->floors as $f) if (is_array($f->rooms ?? null) && $f->rooms) return true; return false; }
function check_plan(mixed $plan): string { if (!is_array($plan->floors ?? null)) throw new ApiError(400, 'Ugyldig plantegning'); return json($plan); }
function warnings_in(mixed $plan): int { return is_array($plan->warnings ?? null) ? count($plan->warnings) : 0; }

function deliver(Store $db, array $org, array $p): void {
  $files = $db->files($p['id'], 'export'); if (!$files) throw new ApiError(400, 'Ingen filer å levere');
  $db->delivered($p['id']); $hook = ['sent' => false];
  if ($org['webhook']) {
    $base = rtrim((string)cfg('BASE_URL', ''), '/'); $body = json(['event' => 'floorplan.delivered', 'project' => ['id' => $p['id'], 'ref' => $p['ref'], 'address' => $p['address'], 'style' => $p['style'], 'rev' => (int)$p['rev']], 'files' => array_map(fn($f) => $f + ['url' => "$base/api/v1/projects/{$p['id']}/files/{$f['id']}"], $files)]);
    $hook = public_post($org['webhook'], $body, ['Content-Type: application/json', 'X-Planskann-Signature: sha256=' . hash_hmac('sha256', $body, $org['secret'])]);
  }
  out(['status' => 'delivered', 'webhook' => $hook]);
}
function send_file(array $f): void {
  header('Content-Type: ' . $f['mime']); header('Content-Length: ' . $f['size']); header('Cache-Control: private, max-age=86400'); header("Content-Security-Policy: default-src 'none'; sandbox");
  header('Content-Disposition: ' . ($f['kind'] === 'photo' ? 'inline' : 'attachment') . "; filename*=UTF-8''" . rawurlencode(str_replace('/', '-', $f['name']))); readfile(Store::path($f['id'])); exit;
}

function first_company(Store $db, string $name): string {
  $old = $db->one('SELECT id FROM ps_orgs ORDER BY created LIMIT 1'); if ($old) { $db->run('DELETE FROM ps_invites WHERE org=?', $old['id']); $db->run('UPDATE ps_orgs SET name=? WHERE id=?', $name, $old['id']); return '/#/invitasjon/' . $db->invite($old['id'], null); }
  $org = $db->addOrg($name);
  // Client styles that came with the installation belong to the first company.
  $f = getenv('PLANSKANN_STYLES') ?: __DIR__ . '/styles.json'; if (is_file($f)) foreach (json_decode((string)file_get_contents($f)) ?: [] as $s) $db->putStyle($org, cut($s->id, 80), json($s));
  return '/#/invitasjon/' . $db->invite($org, null);
}
function route(): void {
  $path = (string)parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH); $at = strpos($path, '/v1/'); if ($at === false) throw new ApiError(404, 'Finnes ikke');
  $seg = array_map('rawurldecode', explode('/', substr($path, $at + 4))); foreach ($seg as $x) if (!mb_check_encoding($x, 'UTF-8')) throw new ApiError(400, 'Ugyldig adresse');
  [$a, $b, $c, $d] = array_pad($seg, 4, ''); $m = $_SERVER['REQUEST_METHOD'] ?? 'GET';
  // Some web hosts block PUT and DELETE, so they can also be sent as POST with this header.
  $over = strtoupper($_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'] ?? ''); if ($m === 'POST' && in_array($over, ['PUT', 'DELETE'], true)) $m = $over;
  if (cfg('DB_DRIVER') !== 'sqlite' && cfg('DB_PASSWORD') === null) {
    // Fresh installation. Knowing the database password proves who owns it.
    if ($a === 'health') out(['ok' => true, 'php' => PHP_VERSION, 'ready' => false, 'setup' => 'password']);
    if ($a !== 'setup' || $m !== 'POST') throw new ApiError(503, 'Portalen er ikke satt opp ennå');
    $i = input(4000); $pw = is_string($i->password ?? null) ? $i->password : ''; $name = cut($i->name ?? '', 100); if ($pw === '' || $name === '') throw new ApiError(400, 'Fyll ut begge feltene'); file_limit('setup', 10);
    try { $db = new Store($pw); } catch (PDOException $e) { $no = (int)($e->errorInfo[1] ?? $e->getCode()); error_log("planskann: setup, database error $no"); if ($no === 1045) throw new ApiError(403, 'Feil passord, eller databasen finnes ikke ennå'); throw new ApiError(502, "Fikk ikke kontakt med databasen (feil $no)"); }
    $path = $db->hasUsers() ? '/#/' : first_company($db, $name); save_secret(['DB_PASSWORD' => $pw]); out(['path' => $path], 201);
  }
  $db = new Store(); $db->dailyCleanup((int)cfg('PHOTO_DAYS', 30)); $ip = $_SERVER['REMOTE_ADDR'] ?? '';
  $email = fn(mixed $e): string => mb_strtolower(trim(is_string($e) ? $e : ''));

  if ($a === 'health') out(['ok' => true, 'php' => PHP_VERSION, 'ready' => $db->hasUsers(), 'setup' => $db->hasUsers() ? null : (is_file(secret_file()) ? 'password' : 'key')]);
  if ($a === 'setup' && $m === 'POST') {
    // Stays open until the first user exists, in case the page is closed halfway.
    $db->limit("setup$ip", 10); $i = input(4000); $saved = is_file(secret_file()); $key = (string)cfg($saved ? 'DB_PASSWORD' : 'SETUP_KEY', ''); $given = $saved ? ($i->password ?? '') : ($i->key ?? '');
    if (strlen($key) < ($saved ? 1 : 20) || $db->hasUsers() || !is_string($given) || !hash_equals($key, $given)) throw new ApiError(403, 'Oppsettet er allerede gjort, eller det du skrev er feil');
    $name = cut($i->name ?? '', 100); if ($name === '') throw new ApiError(400, 'Skriv navnet på firmaet'); out(['path' => first_company($db, $name)], 201);
  }
  if ($a === 'pair' && $m === 'POST') { $db->limit("pair$ip", 30); $i = input(2000); $o = $db->useCode(strtoupper(cut($i->code ?? '', 40))); if (!$o) throw new ApiError(403, 'Koden er ugyldig eller utløpt'); out(['key' => $db->addKey($o, cut($i->device ?? '', 80) ?: 'iPhone', 'phone'), 'organisation' => $db->org($o)['name']]); }
  if ($a === 'login' && $m === 'POST') {
    $i = input(4000); $e = $email($i->email ?? ''); $db->limit("login$ip", 60); $db->limit("login$e", 10); $u = $db->userByEmail($e);
    // Unknown addresses take the same time as known ones.
    $good = password_verify(is_string($i->password ?? null) ? $i->password : '', $u['pass'] ?? '$2y$10$usesomesillystringfore7hnbRJHxXVLeakoG8K30oukPsA.ztMG'); if (!$u || !$good) throw new ApiError(401, 'Feil e-post eller passord'); session_cookie($db->addSession($u['id'])); ok();
  }
  if ($a === 'invite' && $b !== '') {
    $db->limit("invite$ip", 60); $i = $db->peekInvite($b); if ($m === 'GET') out(['organisation' => $i['org_name'], 'email' => $i['email']]);
    if ($m === 'POST') {
      $in = input(4000); $e = $i['email'] ?: $email($in->email ?? ''); $pw = is_string($in->password ?? null) ? $in->password : '';
      if (!filter_var($e, FILTER_VALIDATE_EMAIL) || strlen($e) > 190) throw new ApiError(400, 'Skriv en gyldig e-postadresse'); if (mb_strlen($pw) < 10 || strlen($pw) > 72) throw new ApiError(400, 'Passordet må ha 10 til 72 tegn'); if ($db->userByEmail($e)) throw new ApiError(409, 'Denne e-postadressen har allerede en bruker');
      session_cookie($db->addSession($db->acceptInvite($b, $e, cut($in->name ?? '', 100), $pw))); ok();
    }
  }
  // Phones and other systems use a key. People use a session cookie, which also needs a custom header to change anything.
  $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ''; $user = null; $org = null; $tok = (string)($_COOKIE['ps'] ?? '');
  if (preg_match('/^Bearer (.+)$/', $auth, $x)) $org = $db->orgByKey($x[1]); elseif ($tok !== '' && ($user = $db->session($tok))) $org = $db->org($user['org']);
  if (!$org) throw new ApiError(401, 'Logg inn på nytt'); $o = $org['id']; if ($user && $m !== 'GET' && empty($_SERVER['HTTP_X_PLANSKANN'])) throw new ApiError(403, 'Avvist');

  if ($a === 'logout' && $user) { $db->endSession($tok); session_cookie(''); ok(); }
  if ($a === 'me') out(['organisation' => $org['name'], 'api' => 1, 'user' => $user ? ['id' => $user['id'], 'email' => $user['email'], 'name' => $user['name']] : null]);
  if ($a === 'pairing-code' && $m === 'POST') out(['code' => $db->addCode($o), 'minutes' => 15], 201);
  if ($a === 'settings') {
    if (!$user) throw new ApiError(403, 'Bare for innloggede brukere');
    if ($b === '' && $m === 'GET') out(['name' => $org['name'], 'webhook' => $org['webhook'], 'secret' => $org['secret'], 'users' => $db->users($o), 'keys' => $db->keys($o)]);
    if ($b === '' && $m === 'PUT') { $i = input(4000); $w = trim((string)($i->webhook ?? '')); if ($w !== '' && (parse_url($w, PHP_URL_SCHEME) !== 'https' || !parse_url($w, PHP_URL_HOST) || strlen($w) > 300)) throw new ApiError(400, 'Adressen må starte med https://'); $db->run('UPDATE ps_orgs SET name=?, webhook=? WHERE id=?', cut($i->name ?? '', 100) ?: $org['name'], property_exists($i, 'webhook') ? ($w ?: null) : $org['webhook'], $o); ok(); }
    if ($b === 'keys' && $m === 'POST') out(['key' => $db->addKey($o, cut(input(2000)->label ?? '', 80) ?: 'API')], 201); if ($b === 'keys' && $m === 'DELETE') { $db->run('DELETE FROM ps_keys WHERE org=? AND id=?', $o, $c); ok(); }
    if ($b === 'invite' && $m === 'POST') { $e = $email(input(2000)->email ?? ''); if (!filter_var($e, FILTER_VALIDATE_EMAIL)) throw new ApiError(400, 'Skriv en gyldig e-postadresse'); if ($db->userByEmail($e)) throw new ApiError(409, 'Denne e-postadressen har allerede en bruker'); out(['path' => '/#/invitasjon/' . $db->invite($o, $e)], 201); }
    if ($b === 'users' && $m === 'DELETE') { if ($c === $user['id']) throw new ApiError(400, 'Du kan ikke fjerne deg selv'); $db->removeUser($o, $c); ok(); }
  }
  if ($a === 'styles') {
    if ($m === 'GET') out($db->styles($o)); if ($m === 'PUT') { $s = input(); if (empty($s->id) || empty($s->name) || !is_string($s->id)) throw new ApiError(400, 'Stilen mangler id eller navn'); $db->putStyle($o, cut($s->id, 80), json($s)); ok(); }
    if ($m === 'DELETE' && $b !== '') { $db->run('DELETE FROM ps_styles WHERE org=? AND id=?', $o, $b); ok(); }
  }
  if ($a === 'projects') {
    if ($b === '') { if ($m === 'GET') out(array_map('numbers', $db->projects($o, cut($_GET['q'] ?? '', 100)))); if ($m === 'POST') { $i = (array)input(); if (empty($i['address']) && empty($i['id']) && empty($i['ref'])) throw new ApiError(400, 'Mangler adresse'); out(view($db->saveProject($o, $i))); } throw new ApiError(405, 'Ikke støttet'); }
    $p = $db->project($o, $b); $id = $p['id'];
    if ($c === '' && $m === 'GET') out(view($p, isset($_GET['scan'])) + ['files' => $db->files($id, 'export'), 'photos' => $db->files($id, 'photo')]); if ($c === '' && $m === 'DELETE') { $db->deleteProject($id); ok(); }
    if ($c === 'plan' && $m === 'PUT') { $i = input(); $plan = check_plan($i->plan ?? null); if (!is_int($i->rev ?? null)) throw new ApiError(400, 'Mangler rev'); if (!$db->savePlan($id, $plan, warnings_in($i->plan), $i->rev, isset($i->style) ? cut($i->style, 80) : null)) throw new ApiError(409, 'Tegningen er endret et annet sted', ['rev' => (int)$db->project($o, $id)['rev']]); out(['rev' => $i->rev + 1]); }
    if ($c === 'scan' && $m === 'PUT') { $i = input(40_000_000); if (!has_rooms($i->scan ?? null)) throw new ApiError(400, 'Skannen har ingen rom'); $db->saveScan($id, json($i->scan)); out(view($db->project($o, $id))); }
    if ($c === 'drawing' && $m === 'PUT') { $i = input(); $plan = check_plan($i->plan ?? null); $db->saveDrawing($id, $plan, warnings_in($i->plan), cut($i->scan_at ?? '', 60)); out(view($db->project($o, $id))); }
    if ($c === 'rebuild' && $m === 'POST') { if (!$p['scan']) throw new ApiError(400, 'Prosjektet har ingen skann'); $db->redraw($id); out(view($db->project($o, $id))); }
    if ($c === 'files' || $c === 'photos') {
      $kind = $c === 'photos' ? 'photo' : 'export'; if ($m === 'GET' && $d === '') out($db->files($id, $kind)); if ($m === 'GET') send_file($db->file($id, $kind, $d)); if ($m === 'DELETE' && $d === '') { $db->clearFiles($id, $kind); ok(); }
      if ($m === 'PUT' && $d !== '') { $mime = strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])); if (!in_array($mime, MIMES, true) || ($kind === 'photo' && $mime !== 'image/jpeg')) throw new ApiError(415, 'Filtypen støttes ikke'); $name = implode('/', array_map(fn($x) => mb_substr(preg_replace('/[^\w .()-]/u', '', $x), 0, 90), array_slice($seg, 3, 2))); if (trim($name, ' ./') === '') throw new ApiError(400, 'Ugyldig filnavn'); out($db->putFile($id, $kind, $name, $mime, upload($kind === 'photo' ? 5_000_000 : 80_000_000)), 201); }
    }
    if ($c === 'deliver' && $m === 'POST') deliver($db, $org, $p);
  }
  throw new ApiError(404, 'Finnes ikke');
}
ini_set('display_errors', '0'); ini_set('zend.exception_ignore_args', '1'); header('X-Content-Type-Options: nosniff');
set_error_handler(function (int $n, string $s, string $f, int $l): bool { if (error_reporting() & $n) throw new ErrorException($s, 0, $n, $f, $l); return false; }, E_ALL & ~E_DEPRECATED);
try { route(); } catch (ApiError $e) { out(['error' => $e->getMessage()] + $e->extra, $e->status); } catch (Throwable $e) { error_log('planskann: ' . $e); out(['error' => 'Noe gikk galt'], 500); }
