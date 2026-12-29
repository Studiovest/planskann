<?php
// The API, version 1. See docs/PORTAL-API.md.
declare(strict_types=1);
require __DIR__ . '/lib.php'; require __DIR__ . '/store.php'; require __DIR__ . '/ai.php';

const MIMES = ['image/jpeg', 'image/png', 'application/pdf', 'image/svg+xml', 'application/json'];
const FORMATS = ['jpg', 'png', 'pdf', 'svg'];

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
function session_cookie(string $t): void { setcookie('ps', $t, ['expires' => $t === '' ? 1 : time() + 30 * 86400, 'path' => '/', 'secure' => https(), 'httponly' => true, 'samesite' => 'Strict']); }
function numbers(array $p): array { $p['ai_state'] = (string)($p['ai_state'] ?? ''); foreach (['rev', 'scan_new', 'needs_draw', 'warnings', 'has_plan'] as $k) if (isset($p[$k])) $p[$k] = (int)$p[$k]; return $p; }
function formats(?string $s, array $org): array { $l = array_values(array_intersect(explode(',', (string)($s ?: $org['formats'] ?: 'jpg')), FORMATS)); return $l ?: ['jpg']; }
function view(array $p, array $org, bool $scan = false): array {
  $p['plan'] = $p['plan'] ? json_decode($p['plan']) : null; if ($scan && $p['needs_draw']) $p['scan'] = json_decode((string)$p['scan']); else unset($p['scan']);
  $i = json_decode((string)($p['ai'] ?? ''), true) ?: [];
  $p['ai'] = ['notes' => $i['notes'] ?? [], 'issues' => $i['issues'] ?? [], 'summary' => $i['summary'] ?? null, 'error' => $i['error'] ?? null, 'stopped' => $i['stopped'] ?? null, 'total' => (int)($i['total'] ?? 0), 'left' => count($i['todo'] ?? []), 'usage' => $i['usage'] ?? null, 'finished' => $i['finished'] ?? null, 'model' => $i['model'] ?? null];
  $p['formats'] = formats($p['formats'], $org); $p['scan_link'] = scan_link($p['id']); $p['share'] = $p['share'] ? base_url() . '/#/levering/' . $p['share'] : null;
  unset($p['org'], $p['edited'], $p['ai_lock']); return numbers($p);
}
function tick_key(Store $db): string { $k = $db->one("SELECT v FROM ps_meta WHERE k='tick'")['v'] ?? null; if (!$k) { $k = token(18); try { $db->run("INSERT INTO ps_meta VALUES('tick',?)", $k); } catch (PDOException) { $k = $db->one("SELECT v FROM ps_meta WHERE k='tick'")['v']; } } return $k; }
function long_run(): float { @set_time_limit(150); ignore_user_abort(true); return microtime(true) + (float)cfg('AI_SECONDS', 40); }
function has_rooms(mixed $scan): bool { if (!is_array($scan->floors ?? null)) return false; foreach ($scan->floors as $f) if (is_array($f->rooms ?? null) && $f->rooms) return true; return false; }
function check_plan(mixed $plan): string { if (!is_array($plan->floors ?? null)) throw new ApiError(400, 'Ugyldig plantegning'); return json($plan); }
function warnings_in(mixed $plan): int { return is_array($plan->warnings ?? null) ? count($plan->warnings) : 0; }

function deliver(Store $db, array $org, array $p): void {
  $files = $db->files($p['id'], 'export'); if (!$files) throw new ApiError(400, 'Ingen filer å levere');
  $db->delivered($p['id']); $base = base_url();
  $hook = notify($org, $db->project($org['id'], $p['id']), 'floorplan.delivered', ['files' => array_map(fn($f) => $f + ['url' => "$base/api/v1/projects/{$p['id']}/files/{$f['id']}"], $files)], 10);
  out(['status' => 'delivered', 'webhook' => $hook]);
}
function send_file(array $f): void {
  header('Content-Type: ' . $f['mime']); header('Content-Length: ' . $f['size']); header('Cache-Control: private, no-store'); header("Content-Security-Policy: default-src 'none'; sandbox");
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
  // Scheduled call that keeps Claude's checks going when no phone or browser is open.
  if ($a === 'tick') { if (!hash_equals(tick_key($db), (string)($_GET['key'] ?? ''))) throw new ApiError(403, 'Avvist'); out(['worked' => ai_tick($db, long_run())]); }
  // Delivery page for the end customer, opened from a link. Shows only the finished files.
  if ($a === 'share' && $b !== '') {
    $db->limit("share$ip", 300); $p = strlen($b) >= 20 ? $db->one('SELECT * FROM ps_projects WHERE share=?', $b) : null; if (!$p) throw new ApiError(404, 'Lenken virker ikke lenger');
    if ($c === '') { $org = $db->org($p['org']); out(['organisation' => $org['name'], 'address' => $p['address'], 'unit' => $p['unit'], 'postcode' => $p['postcode'], 'city' => $p['city'], 'delivered' => $p['delivered'], 'files' => $db->files($p['id'], 'export')]); }
    if ($c === 'files' && $d !== '') send_file($db->file($p['id'], 'export', $d));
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
  $admin = !$user || $user['role'] === 'admin';
  if ($a === 'me') out(['organisation' => $org['name'], 'api' => 1, 'ai' => ai_ready($org), 'formats' => formats(null, $org), 'user' => $user ? ['id' => $user['id'], 'email' => $user['email'], 'name' => $user['name'], 'role' => $user['role']] : null]);
  if ($a === 'pairing-code' && $m === 'POST') out(['code' => $db->addCode($o), 'minutes' => 15], 201);
  if ($a === 'settings') {
    if (!$user) throw new ApiError(403, 'Bare for innloggede brukere'); if (!$admin) throw new ApiError(403, 'Bare administratorer kan endre innstillingene');
    if ($b === '' && $m === 'GET') {
      $key = ai_open($org['ai_key']); $u = $db->usageSince($o, gmdate('Y-m-01\T00:00:00\Z'));
      out(['name' => $org['name'], 'webhook' => $org['webhook'], 'secret' => $org['secret'], 'users' => $db->users($o), 'keys' => $db->keys($o), 'formats' => formats(null, $org), 'tick' => base_url() . '/api/v1/tick?key=' . tick_key($db),
        'ai' => ['on' => (bool)(int)$org['ai_on'], 'model' => ai_model($org), 'models' => array_map(fn($m) => $m[0], AI_MODELS), 'key' => $key ? '…' . substr($key, -4) : null, 'month' => ['projects' => (int)$u['projects'], 'usd' => round((float)$u['usd'], 2)]]]);
    }
    if ($b === '' && $m === 'PUT') {
      $i = input(4000); $w = trim((string)($i->webhook ?? '')); if ($w !== '' && (parse_url($w, PHP_URL_SCHEME) !== 'https' || !parse_url($w, PHP_URL_HOST) || strlen($w) > 300)) throw new ApiError(400, 'Adressen må starte med https://');
      $f = property_exists($i, 'formats') ? implode(',', array_intersect(is_array($i->formats) ? $i->formats : explode(',', (string)$i->formats), FORMATS)) : $org['formats'];
      $model = property_exists($i, 'ai_model') && isset(AI_MODELS[$i->ai_model]) ? $i->ai_model : $org['ai_model']; $on = property_exists($i, 'ai_on') ? (int)(bool)$i->ai_on : (int)$org['ai_on'];
      if ($on && !ai_open($org['ai_key'])) throw new ApiError(400, 'Legg inn en nøkkel fra Anthropic først');
      $db->run('UPDATE ps_orgs SET name=?, webhook=?, formats=?, ai_model=?, ai_on=? WHERE id=?', cut($i->name ?? '', 100) ?: $org['name'], property_exists($i, 'webhook') ? ($w ?: null) : $org['webhook'], $f ?: 'jpg', $model, $on, $o); ok();
    }
    if ($b === 'ai-key' && $m === 'PUT') { $k = trim((string)(input(2000)->key ?? '')); if (!preg_match('/^sk-ant-[A-Za-z0-9_-]{20,200}$/', $k)) throw new ApiError(400, 'Det ser ikke ut som en nøkkel fra Anthropic (den starter med sk-ant-)'); $db->run('UPDATE ps_orgs SET ai_key=?, ai_on=1 WHERE id=?', ai_seal($k), $o); ok(); }
    if ($b === 'ai-key' && $m === 'DELETE') { $db->run('UPDATE ps_orgs SET ai_key=NULL, ai_on=0 WHERE id=?', $o); ok(); }
    if ($b === 'users' && $m === 'PUT' && $c !== '') { $r = (string)(input(1000)->role ?? ''); if (!in_array($r, ['admin', 'member'], true)) throw new ApiError(400, 'Ukjent rolle'); if ($c === $user['id']) throw new ApiError(400, 'Du kan ikke endre din egen rolle'); $db->run('UPDATE ps_users SET role=? WHERE org=? AND id=?', $r, $o, $c); ok(); }
    if ($b === 'keys' && $m === 'POST') out(['key' => $db->addKey($o, cut(input(2000)->label ?? '', 80) ?: 'API')], 201); if ($b === 'keys' && $m === 'DELETE') { $db->run('DELETE FROM ps_keys WHERE org=? AND id=?', $o, $c); ok(); }
    if ($b === 'invite' && $m === 'POST') { $in = input(2000); $e = $email($in->email ?? ''); $role = ($in->role ?? '') === 'member' ? 'member' : 'admin'; if (!filter_var($e, FILTER_VALIDATE_EMAIL)) throw new ApiError(400, 'Skriv en gyldig e-postadresse'); if ($db->userByEmail($e)) throw new ApiError(409, 'Denne e-postadressen har allerede en bruker'); out(['path' => '/#/invitasjon/' . $db->invite($o, $e, $role)], 201); }
    if ($b === 'users' && $m === 'DELETE') { if ($c === $user['id']) throw new ApiError(400, 'Du kan ikke fjerne deg selv'); $db->removeUser($o, $c); ok(); }
  }
  if ($a === 'styles') {
    if ($m === 'GET') out($db->styles($o)); if ($m === 'PUT') { $s = input(); if (empty($s->id) || empty($s->name) || !is_string($s->id)) throw new ApiError(400, 'Stilen mangler id eller navn'); $db->putStyle($o, cut($s->id, 80), json($s)); ok(); }
    if ($m === 'DELETE' && $b !== '') { $db->run('DELETE FROM ps_styles WHERE org=? AND id=?', $o, $b); ok(); }
  }
  if ($a === 'projects') {
    if ($b === '') { if ($m === 'GET') out(array_map('numbers', $db->projects($o, cut($_GET['q'] ?? '', 100)))); if ($m === 'POST') { $i = (array)input(); if (empty($i['address']) && empty($i['id']) && empty($i['ref'])) throw new ApiError(400, 'Mangler adresse'); if (array_key_exists('formats', $i)) $i['formats'] = implode(',', array_intersect(is_array($i['formats']) ? $i['formats'] : explode(',', (string)$i['formats']), FORMATS)) ?: null; $p = $db->saveProject($o, $i); $new = $p['created'] === $p['updated'] && $p['status'] === 'new'; if ($new) notify($org, $p, 'project.created'); out(view($p, $org)); } throw new ApiError(405, 'Ikke støttet'); }
    $p = $db->project($o, $b); $id = $p['id'];
    if ($c === '' && $m === 'GET') out(view($p, $org, isset($_GET['scan'])) + ['files' => $db->files($id, 'export'), 'photos' => $db->files($id, 'photo')]); if ($c === '' && $m === 'DELETE') { $db->deleteProject($id); ok(); }
    if ($c === 'plan' && $m === 'PUT') { $i = input(); $plan = check_plan($i->plan ?? null); if (!is_int($i->rev ?? null)) throw new ApiError(400, 'Mangler rev'); if (!$db->savePlan($id, $plan, warnings_in($i->plan), $i->rev, isset($i->style) ? cut($i->style, 80) : null)) throw new ApiError(409, 'Tegningen er endret et annet sted', ['rev' => (int)$db->project($o, $id)['rev']]); out(['rev' => $i->rev + 1]); }
    if ($c === 'scan' && $m === 'PUT') { $i = input(40_000_000); if (!has_rooms($i->scan ?? null)) throw new ApiError(400, 'Skannen har ingen rom'); $db->saveScan($id, json($i->scan)); $p = $db->project($o, $id); notify($org, $p, 'project.status'); out(view($p, $org)); }
    if ($c === 'drawing' && $m === 'PUT') { $i = input(); $plan = check_plan($i->plan ?? null); if ($db->saveDrawing($id, $plan, warnings_in($i->plan), cut($i->scan_at ?? '', 60))) ai_start($db, $org, $id); out(view($db->project($o, $id), $org)); }
    if ($c === 'rebuild' && $m === 'POST') { if (!$p['scan']) throw new ApiError(400, 'Prosjektet har ingen skann'); $db->redraw($id); out(view($db->project($o, $id), $org)); }
    // Claude's checks. Each call works for up to 40 seconds; call again while ai_state is rooms or review.
    if ($c === 'ai' && $m === 'POST') {
      $i = json_decode(raw(1000)) ?: new stdClass();
      if (($i->action ?? '') === 'restart') { if (!$p['plan']) throw new ApiError(400, 'Prosjektet har ingen tegning'); if (!ai_ready($org)) throw new ApiError(400, 'Claude er ikke slått på under Innstillinger'); if ((int)$p['edited']) throw new ApiError(409, 'Tegningen er redigert. Claude sjekker bare tegninger som ingen har endret.'); ai_start($db, $org, $id); }
      out(in_array($db->project($o, $id)['ai_state'], ['rooms', 'review'], true) ? ai_work($db, $org, $id, long_run()) : ai_progress($db->project($o, $id)));
    }
    if ($c === 'share' && $m === 'POST') { $t = $p['share'] ?: token(18); $db->run('UPDATE ps_projects SET share=? WHERE id=?', $t, $id); out(['url' => base_url() . '/#/levering/' . $t]); }
    if ($c === 'share' && $m === 'DELETE') { $db->run('UPDATE ps_projects SET share=NULL WHERE id=?', $id); ok(); }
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
