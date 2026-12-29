<?php
// Database. Every query is scoped to one company, so clients never see each other's work. Tables start with ps_.
declare(strict_types=1);

final class Store {
  public PDO $db;
  private bool $lite;
  private const LIST = 'id,ref,address,postcode,city,unit,first_floor,style,status,rev,scan_at,scan_new,needs_draw,warnings,ai_state,formats,note,created,updated,(plan IS NOT NULL) AS has_plan';

  public function __construct(?string $password = null) {
    $this->lite = cfg('DB_DRIVER') === 'sqlite';
    $this->db = $this->lite ? new PDO('sqlite:' . data_dir() . '/planskann.sqlite')
      : new PDO('mysql:host=' . cfg('DB_HOST', 'localhost') . ';dbname=' . cfg('DB_NAME', '') . ';charset=utf8mb4', (string)cfg('DB_USER', ''), $password ?? (string)cfg('DB_PASSWORD', ''), [PDO::ATTR_TIMEOUT => 8, PDO::MYSQL_ATTR_FOUND_ROWS => true]);
    $this->db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $this->db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    if ($this->lite) $this->db->exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000'); else $this->db->setAttribute(PDO::ATTR_EMULATE_PREPARES, false);
    $this->migrate();
  }
  private function migrate(): void {
    $v = 0; try { $v = (int)$this->db->query("SELECT v FROM ps_meta WHERE k='schema'")->fetchColumn(); } catch (PDOException) { /* first run */ }
    if ($v >= 2) return;
    $id = $this->lite ? 'TEXT' : 'VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin'; $t = $this->lite ? 'TEXT' : 'VARCHAR(300)'; $long = $this->lite ? 'TEXT' : 'LONGTEXT'; $end = $this->lite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $mail = $this->lite ? 'TEXT' : 'VARCHAR(190)';
    if ($v < 1) foreach ([
      "ps_meta(k $id PRIMARY KEY, v $t)",
      "ps_orgs(id $id PRIMARY KEY, name $t NOT NULL, webhook $t, secret $id NOT NULL, created $id)",
      "ps_users(id $id PRIMARY KEY, org $id NOT NULL, email $mail NOT NULL UNIQUE, name $t, pass $t NOT NULL, created $id)",
      "ps_sessions(hash $id PRIMARY KEY, user $id NOT NULL, expires BIGINT)",
      "ps_invites(hash $id PRIMARY KEY, org $id NOT NULL, email $mail, expires BIGINT)",
      "ps_keys(hash $id PRIMARY KEY, id $id UNIQUE, org $id NOT NULL, label $t, kind $id, created $id, used $id)",
      "ps_codes(hash $id PRIMARY KEY, org $id NOT NULL, expires BIGINT)",
      "ps_tries(k $id PRIMARY KEY, n INT, t BIGINT)",
      "ps_projects(id $id PRIMARY KEY, org $id NOT NULL, ref $mail, address $t, postcode $t, city $t, unit $t, first_floor $t, style $id, status $id, plan $long, rev INT DEFAULT 0, scan $long, scan_at $id, scan_new INT DEFAULT 0, needs_draw INT DEFAULT 0, edited INT DEFAULT 0, warnings INT DEFAULT 0, delivered $id, created $id, updated $id, UNIQUE(org, ref))",
      "ps_files(id $id PRIMARY KEY, project $id NOT NULL, kind $id NOT NULL, name $mail, mime $id, size BIGINT, created $id, UNIQUE(project, kind, name))",
      "ps_styles(org $id, id $id, data $long, updated $id, PRIMARY KEY(org, id))",
    ] as $sql) $this->db->exec("CREATE TABLE IF NOT EXISTS $sql$end");
    // Version 2: Claude's checks, roles, order formats and share links. Columns that already exist are skipped.
    foreach (['ps_orgs' => ["ai_key $long", "ai_model $id", 'ai_on INT DEFAULT 0', "formats $id"], 'ps_users' => ["role $id"], 'ps_invites' => ["role $id"],
      'ps_projects' => ["ai_state $id", "ai $long", 'ai_lock BIGINT DEFAULT 0', "share $id", "formats $id", "note $t"]] as $table => $cols)
      foreach ($cols as $c) { try { $this->db->exec("ALTER TABLE $table ADD COLUMN $c"); } catch (PDOException) { /* already added */ } }
    $this->db->exec("CREATE TABLE IF NOT EXISTS ps_usage(id $id PRIMARY KEY, org $id NOT NULL, project $id, at $id, model $id, tin INT, tout INT, usd DOUBLE)$end");
    $this->run("DELETE FROM ps_meta WHERE k='schema'"); try { $this->run("INSERT INTO ps_meta VALUES('schema','2')"); } catch (PDOException) { /* another request did it */ }
  }
  public function q(string $sql, mixed ...$a): array { $s = $this->db->prepare($sql); $s->execute($a); return $s->fetchAll(); }
  public function one(string $sql, mixed ...$a): ?array { return $this->q($sql, ...$a)[0] ?? null; }
  /** Number of rows that matched. */
  public function run(string $sql, mixed ...$a): int { $s = $this->db->prepare($sql); $s->execute($a); return $s->rowCount(); }
  public function atomic(callable $f): mixed { $this->db->beginTransaction(); try { $r = $f(); $this->db->commit(); return $r; } catch (Throwable $e) { $this->db->rollBack(); throw $e; } }

  /** Counts attempts per quarter of an hour. */
  public function limit(string $what, int $max): void {
    $k = sha($what); $t = time(); $this->run('DELETE FROM ps_tries WHERE t<?', $t - 900);
    if (!$this->run('UPDATE ps_tries SET n=n+1 WHERE k=?', $k)) { try { $this->run('INSERT INTO ps_tries VALUES(?,1,?)', $k, $t); } catch (PDOException) { $this->run('UPDATE ps_tries SET n=n+1 WHERE k=?', $k); } }
    if ((int)$this->one('SELECT n FROM ps_tries WHERE k=?', $k)['n'] > $max) throw new ApiError(429, 'For mange forsøk. Vent et kvarter.');
  }

  // companies, users and keys
  public function org(string $id): ?array { return $this->one('SELECT * FROM ps_orgs WHERE id=?', $id); }
  public function hasOrgs(): bool { return (bool)$this->one('SELECT id FROM ps_orgs LIMIT 1'); }
  public function hasUsers(): bool { return (bool)$this->one('SELECT id FROM ps_users LIMIT 1'); }
  public function addOrg(string $name): string { $id = uuid(); $this->run('INSERT INTO ps_orgs(id,name,webhook,secret,created) VALUES(?,?,?,?,?)', $id, $name, null, bin2hex(random_bytes(24)), now()); return $id; }
  public function invite(string $org, ?string $email, string $role = 'admin'): string { $t = token(); $this->run('INSERT INTO ps_invites(hash,org,email,expires,role) VALUES(?,?,?,?,?)', sha($t), $org, $email, time() + 7 * 86400, $role); return $t; }
  public function peekInvite(string $t): array { return $this->one('SELECT i.*, o.name AS org_name FROM ps_invites i JOIN ps_orgs o ON o.id=i.org WHERE i.hash=? AND i.expires>?', sha($t), time()) ?? throw new ApiError(404, 'Invitasjonen er brukt eller utløpt'); }
  public function acceptInvite(string $t, string $email, string $name, string $pass): string {
    return $this->atomic(function () use ($t, $email, $name, $pass) {
      $i = $this->peekInvite($t); if (!$this->run('DELETE FROM ps_invites WHERE hash=?', sha($t))) throw new ApiError(404, 'Invitasjonen er brukt eller utløpt');
      $id = uuid(); $this->run('INSERT INTO ps_users(id,org,email,name,pass,created,role) VALUES(?,?,?,?,?,?,?)', $id, $i['org'], $email, $name, password_hash($pass, PASSWORD_DEFAULT), now(), $i['role'] ?: 'admin'); return $id;
    });
  }
  public function userByEmail(string $e): ?array { return $this->one('SELECT * FROM ps_users WHERE email=?', $e); }
  public function users(string $org): array { return $this->q("SELECT id,email,name,created,COALESCE(role,'admin') AS role FROM ps_users WHERE org=? ORDER BY created", $org); }
  public function removeUser(string $org, string $id): void { if ($this->run('DELETE FROM ps_users WHERE org=? AND id=?', $org, $id)) $this->run('DELETE FROM ps_sessions WHERE user=?', $id); }
  public function addSession(string $user): string { $t = token(32); $this->run('DELETE FROM ps_sessions WHERE expires<?', time()); $this->run('INSERT INTO ps_sessions VALUES(?,?,?)', sha($t), $user, time() + 30 * 86400); return $t; }
  public function session(string $t): ?array { return $this->one("SELECT u.id,u.org,u.email,u.name,COALESCE(u.role,'admin') AS role FROM ps_sessions s JOIN ps_users u ON u.id=s.user WHERE s.hash=? AND s.expires>?", sha($t), time()); }
  public function endSession(string $t): void { $this->run('DELETE FROM ps_sessions WHERE hash=?', sha($t)); }
  public function addKey(string $org, string $label, string $kind = 'api'): string { $k = 'ps_' . token(); $this->run('INSERT INTO ps_keys VALUES(?,?,?,?,?,?,?)', sha($k), uuid(), $org, $label, $kind, now(), null); return $k; }
  public function keys(string $org): array { return $this->q('SELECT id,label,kind,created,used FROM ps_keys WHERE org=? ORDER BY created DESC', $org); }
  public function orgByKey(string $k): ?array { $r = $this->one('SELECT o.* FROM ps_keys k JOIN ps_orgs o ON o.id=k.org WHERE k.hash=?', sha($k)); if ($r) $this->run('UPDATE ps_keys SET used=? WHERE hash=?', now(), sha($k)); return $r; }
  public function addCode(string $org): string { $c = ''; for ($i = 0; $i < 10; $i++) $c .= 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[random_int(0, 31)]; $this->run('INSERT INTO ps_codes VALUES(?,?,?)', sha($c), $org, time() + 900); return $c; }
  public function useCode(string $c): ?string { $r = $this->one('SELECT * FROM ps_codes WHERE hash=? AND expires>?', sha($c), time()); return $r && $this->run('DELETE FROM ps_codes WHERE hash=?', sha($c)) ? $r['org'] : null; }

  // projects
  public function project(string $org, string $id): array { return $this->one('SELECT * FROM ps_projects WHERE org=? AND id=?', $org, $id) ?? throw new ApiError(404, 'Fant ikke prosjektet'); }
  public function projects(string $org, string $s): array { $l = '%' . addcslashes($s, '%_\\') . '%'; $e = $this->lite ? " ESCAPE '\\'" : ''; return $this->q('SELECT ' . self::LIST . " FROM ps_projects WHERE org=? AND (COALESCE(address,'') LIKE ?$e OR COALESCE(city,'') LIKE ?$e OR COALESCE(ref,'') LIKE ?$e) ORDER BY updated DESC, created DESC LIMIT 1000", $org, $l, $l, $l); }
  public function saveProject(string $org, array $b): array {
    $ref = isset($b['ref']) && $b['ref'] !== '' ? cut($b['ref'], 190) : null;
    $find = fn() => $ref !== null ? $this->one('SELECT * FROM ps_projects WHERE org=? AND ref=?', $org, $ref) : null;
    $old = !empty($b['id']) ? $this->project($org, (string)$b['id']) : $find();
    if (!$old) {
      $id = uuid();
      $t = now(); try { $this->run('INSERT INTO ps_projects(id,org,ref,address,postcode,city,unit,first_floor,style,formats,note,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', $id, $org, $ref, ...array_map(fn($k) => isset($b[$k]) ? cut($b[$k], 300) : null, ['address', 'postcode', 'city', 'unit']), ...[cut($b['first_floor'] ?? '', 60) ?: '1.etasje', isset($b['style']) ? cut($b['style'], 80) : null, isset($b['formats']) ? cut($b['formats'], 40) : null, isset($b['note']) ? cut($b['note'], 300) : null, 'new', $t, $t]); return $this->project($org, $id); }
      catch (PDOException $e) { $old = $find(); if (!$old) throw $e; } // the same phone sent it twice at once
    }
    $f = fn(string $k, int $n = 300) => array_key_exists($k, $b) ? ($b[$k] === null ? null : cut($b[$k], $n)) : $old[$k];
    $this->run('UPDATE ps_projects SET ref=?,address=?,postcode=?,city=?,unit=?,first_floor=?,style=?,formats=?,note=?,updated=? WHERE id=?', $ref ?? $old['ref'], $f('address'), $f('postcode'), $f('city'), $f('unit'), $f('first_floor', 60), $f('style', 80), $f('formats', 40), $f('note', 300), now(), $old['id']);
    return $this->project($org, $old['id']);
  }
  /** Saves an edited plan only if the caller had the newest version. */
  public function savePlan(string $id, string $plan, int $warnings, int $rev, ?string $style): bool { return $this->run("UPDATE ps_projects SET plan=?, rev=rev+1, edited=1, needs_draw=0, warnings=?, style=COALESCE(?,style), status=CASE WHEN status='delivered' THEN status ELSE 'draft' END, ai_state=CASE WHEN ai_state IN ('rooms','review') THEN 'stopped' ELSE ai_state END, updated=? WHERE id=? AND rev=?", $plan, $warnings, $style, now(), $id, $rev) === 1; }
  /** Claude's changes. Only applied while nobody has edited the drawing. */
  public function savePlanByAi(string $id, string $plan, int $warnings, int $rev): bool { return $this->run("UPDATE ps_projects SET plan=?, rev=rev+1, warnings=?, updated=? WHERE id=? AND rev=? AND edited=0", $plan, $warnings, now(), $id, $rev) === 1; }
  /** A new scan is drawn by the web app, unless someone has already edited the plan. */
  public function saveScan(string $id, string $scan): void { $this->run("UPDATE ps_projects SET scan=?, scan_at=?, scan_new=CASE WHEN edited=1 THEN 1 ELSE 0 END, needs_draw=CASE WHEN edited=1 THEN 0 ELSE 1 END, status=CASE WHEN edited=1 THEN status ELSE 'scanned' END, ai_state=CASE WHEN edited=1 THEN ai_state ELSE '' END, updated=? WHERE id=?", $scan, now() . '#' . bin2hex(random_bytes(3)), now(), $id); }
  /** Stores the drawing made from a scan. Ignored if a newer scan or an edit came first. */
  public function saveDrawing(string $id, string $plan, int $warnings, string $scanAt): bool { return $this->run("UPDATE ps_projects SET plan=?, rev=rev+1, needs_draw=0, warnings=?, updated=? WHERE id=? AND needs_draw=1 AND scan_at=?", $plan, $warnings, now(), $id, $scanAt) === 1; }
  public function setState(string $id, string $status, string $ai, ?array $info = null): void { $this->run('UPDATE ps_projects SET status=?, ai_state=?, ai=COALESCE(?,ai), ai_lock=0, updated=? WHERE id=?', $status, $ai, $info === null ? null : json($info), now(), $id); }
  public function redraw(string $id): void { $this->run("UPDATE ps_projects SET edited=0, scan_new=0, needs_draw=1, status='scanned', ai_state='', updated=? WHERE id=?", now(), $id); }
  public function delivered(string $id): void { $this->run("UPDATE ps_projects SET status='delivered', delivered=?, updated=? WHERE id=?", now(), now(), $id); }

  // files
  public function files(string $p, string $kind): array { return $this->q('SELECT id,kind,name,mime,size,created FROM ps_files WHERE project=? AND kind=? ORDER BY name', $p, $kind); }
  public function file(string $p, string $kind, string $id): array { return $this->one('SELECT * FROM ps_files WHERE project=? AND kind=? AND id=?', $p, $kind, $id) ?? throw new ApiError(404, 'Fant ikke filen'); }
  public static function path(string $id): string { return data_dir() . '/files/' . preg_replace('/[^a-f0-9-]/', '', $id); }
  public function putFile(string $p, string $kind, string $name, string $mime, string $tmp): array {
    $id = uuid(); $size = (int)filesize($tmp); if (!rename($tmp, self::path($id))) throw new RuntimeException('Kan ikke lagre filen');
    $old = $this->atomic(function () use ($p, $kind, $name, $mime, $id, $size) { $o = $this->one('SELECT id FROM ps_files WHERE project=? AND kind=? AND name=?', $p, $kind, $name); if ($o) $this->run('DELETE FROM ps_files WHERE id=?', $o['id']); $this->run('INSERT INTO ps_files(id,project,kind,name,mime,size,created) VALUES(?,?,?,?,?,?,?)', $id, $p, $kind, $name, $mime, $size, now()); return $o; });
    if ($old) @unlink(self::path($old['id']));
    return ['id' => $id, 'name' => $name, 'mime' => $mime, 'size' => $size];
  }
  public function clearFiles(string $p, string $kind): void { foreach ($this->files($p, $kind) as $f) { $this->run('DELETE FROM ps_files WHERE id=?', $f['id']); @unlink(self::path($f['id'])); } }
  public function deleteProject(string $id): void { $this->clearFiles($id, 'photo'); $this->clearFiles($id, 'export'); $this->run('DELETE FROM ps_usage WHERE project=?', $id); $this->run('DELETE FROM ps_projects WHERE id=?', $id); }
  /** Scan photos show people's homes, so they are removed a while after delivery. Runs once a day, on the first visit. */
  public function dailyCleanup(int $days): void {
    $day = gmdate('Y-m-d'); if (($this->one("SELECT v FROM ps_meta WHERE k='cleanup'")['v'] ?? '') === $day) return;
    $this->run("DELETE FROM ps_meta WHERE k='cleanup'"); try { $this->run("INSERT INTO ps_meta VALUES('cleanup',?)", $day); } catch (PDOException) { return; }
    foreach ($this->q("SELECT DISTINCT p.id FROM ps_projects p JOIN ps_files f ON f.project=p.id AND f.kind='photo' WHERE p.delivered<?", gmdate('Y-m-d\TH:i:s\Z', time() - $days * 86400)) as $p) $this->clearFiles($p['id'], 'photo');
    foreach (glob(data_dir() . '/tmp-*') ?: [] as $f) if (filemtime($f) < time() - 86400) @unlink($f);
  }
  /** Lets one request at a time work on a project's checks. A lock older than four minutes is from a request that died. */
  public function lock(string $id): bool { $t = time(); return $this->run('UPDATE ps_projects SET ai_lock=? WHERE id=? AND (ai_lock IS NULL OR ai_lock<?)', $t, $id, $t - 240) === 1; }
  public function unlock(string $id): void { $this->run('UPDATE ps_projects SET ai_lock=0 WHERE id=?', $id); }
  public function usage(string $org, string $project, string $model, int $in, int $out, float $usd): void { $this->run('INSERT INTO ps_usage(id,org,project,at,model,tin,tout,usd) VALUES(?,?,?,?,?,?,?,?)', uuid(), $org, $project, now(), $model, $in, $out, $usd); }
  public function usageSince(string $org, string $from): array { return $this->one('SELECT COUNT(DISTINCT project) AS projects, COALESCE(SUM(usd),0) AS usd, COALESCE(SUM(tin),0) AS tin, COALESCE(SUM(tout),0) AS tout FROM ps_usage WHERE org=? AND at>=?', $org, $from); }
  // styles
  public function styles(string $org): array { return array_map(fn($r) => json_decode($r['data']), $this->q('SELECT data FROM ps_styles WHERE org=? ORDER BY updated DESC', $org)); }
  public function putStyle(string $org, string $id, string $json): void { $this->atomic(function () use ($org, $id, $json) { $this->run('DELETE FROM ps_styles WHERE org=? AND id=?', $org, $id); $this->run('INSERT INTO ps_styles(org,id,data,updated) VALUES(?,?,?,?)', $org, $id, $json, now()); }); }
}
