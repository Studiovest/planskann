<?php
// Claude checks every new drawing in two steps, before a person does the final review:
// 1. Room by room, Claude looks at the scan photos and adds what the LiDAR scanner cannot see (showers, worktops, heat pumps …),
//    corrects room types and notes anything that looks wrong.
// 2. Claude reads the whole drawing and lists errors for the person who checks it.
// One request does one call, so this runs on plain web hosting. The phone, the web app or a scheduled call keeps it going.
declare(strict_types=1);

final class AiError extends RuntimeException {
  public function __construct(string $m, public bool $retry = false) { parent::__construct($m); }
}

const AI_MODELS = [
  // USD per million tokens: input, output
  'claude-sonnet-5-6' => ['Claude Sonnet 5.6 (anbefalt)', 2.0, 10.0],
  'claude-haiku-5-5' => ['Claude Haiku 5.5 (billigst)', 0.10, 0.50],
];
const AI_DEFAULT = 'claude-sonnet-5-6';

// Fixed interior Claude may add: [Norwegian name, width, depth]. Sizes match engine/src/fixtures.js.
const AI_ITEMS = [
  'dusj' => ['Dusj, firkantet', 0.9, 0.9], 'dusjhjorne' => ['Dusj, buet front', 0.9, 0.9], 'badekar' => ['Badekar', 1.7, 0.75], 'toalett' => ['Toalett', 0.4, 0.65],
  'servant' => ['Servant', 0.6, 0.45], 'dobbelservant' => ['Dobbel servant', 1.2, 0.48], 'badstuebenk' => ['Badstuebenk', 1.8, 0.6], 'boblebad' => ['Boblebad', 2.0, 2.0],
  'benk' => ['Kjøkkenbenk', 1.8, 0.6], 'kjokkenoy' => ['Kjøkkenøy', 2.0, 0.9], 'overskap' => ['Overskap', 1.2, 0.35], 'oppvaskkum' => ['Oppvaskkum', 0.8, 0.5],
  'platetopp' => ['Platetopp', 0.6, 0.52], 'komfyr' => ['Komfyr', 0.6, 0.6], 'stekeovn' => ['Stekeovn', 0.6, 0.6], 'kjoleskap' => ['Kjøleskap', 0.6, 0.62], 'oppvaskmaskin' => ['Oppvaskmaskin', 0.6, 0.6],
  'vaskemaskin' => ['Vaskemaskin', 0.6, 0.6], 'torketrommel' => ['Tørketrommel', 0.6, 0.6], 'utslagsvask' => ['Utslagsvask', 0.55, 0.45], 'varmtvann' => ['Varmtvannsbereder', 0.6, 0.6],
  'garderobe' => ['Garderobeskap', 2.0, 0.6], 'skyvedorsskap' => ['Skyvedørsgarderobe', 2.0, 0.65], 'skap' => ['Skap', 1.0, 0.5], 'hylle' => ['Hylle', 1.0, 0.3],
  'peis' => ['Peis', 1.2, 0.6], 'vedovn' => ['Vedovn', 0.5, 0.45], 'hjornepeis' => ['Hjørnepeis', 1.0, 1.0], 'varmepumpe' => ['Varmepumpe', 0.85, 0.22],
  'elskap' => ['Sikringsskap', 0.6, 0.15], 'pipe' => ['Pipe', 0.5, 0.5],
];
// Items that can run along a wall, so a length makes sense.
const AI_LONG = ['benk', 'kjokkenoy', 'overskap', 'garderobe', 'skyvedorsskap', 'skap', 'hylle', 'badstuebenk', 'dobbelservant'];
const AI_ROOMS = ['stue' => 'Stue', 'spisestue' => 'Spisestue', 'kjokken' => 'Kjøkken', 'soverom' => 'Soverom', 'gang' => 'Gang', 'entre' => 'Entré', 'kontor' => 'Kontor', 'loftstue' => 'Loftstue',
  'kjellerstue' => 'Kjellerstue', 'garderobe' => 'Garderobe', 'bod' => 'Bod', 'trapp' => 'Trapp', 'bad' => 'Bad', 'wc' => 'WC', 'vaskerom' => 'Vaskerom', 'badstue' => 'Badstue',
  'teknisk' => 'Teknisk rom', 'garasje' => 'Garasje', 'hage' => 'Vinterhage', 'balkong' => 'Balkong', 'terrasse' => 'Terrasse', 'veranda' => 'Veranda', 'annet' => 'Rom'];
// Names the app suggests by itself. Claude may replace these, never a name a person typed.
const AI_AUTO_NAMES = ['Rom', 'Stue', 'Spisestue', 'Kjøkken', 'Soverom', 'Gang', 'Entré', 'Kontor', 'Bod', 'Bad', 'WC', 'Vaskerom', 'Garderobe', 'Teknisk rom', 'Trapp'];

/* ---------- the key is stored encrypted, with a key file outside the database ---------- */
function ai_secret(): string {
  $f = data_dir() . '/ai.key';
  if (!is_file($f)) { $t = $f . '.' . bin2hex(random_bytes(4)); file_put_contents($t, random_bytes(32)); chmod($t, 0600); if (@link($t, $f) || is_file($f)) @unlink($t); else rename($t, $f); }
  $k = (string)file_get_contents($f); if (strlen($k) !== 32) throw new RuntimeException('Ødelagt nøkkelfil'); return $k;
}
function ai_seal(string $plain): string { $iv = random_bytes(12); $c = openssl_encrypt($plain, 'aes-256-gcm', ai_secret(), OPENSSL_RAW_DATA, $iv, $tag); return 'v1:' . base64_encode($iv . $tag . $c); }
function ai_open(?string $sealed): ?string {
  if (!$sealed || !str_starts_with($sealed, 'v1:')) return null; $b = base64_decode(substr($sealed, 3), true); if ($b === false || strlen($b) < 29) return null;
  $p = openssl_decrypt(substr($b, 28), 'aes-256-gcm', ai_secret(), OPENSSL_RAW_DATA, substr($b, 0, 12), substr($b, 12, 16)); return $p === false ? null : $p;
}
function ai_ready(array $org): bool { return (int)$org['ai_on'] === 1 && ai_open($org['ai_key']) !== null; }
function ai_model(array $org): string { return isset(AI_MODELS[$org['ai_model'] ?? '']) ? $org['ai_model'] : AI_DEFAULT; }

/* ---------- one call to Claude, with the answer forced into a fixed shape ---------- */
function claude(string $key, string $model, string $system, array $content, array $tool, int $max = 2500): array {
  $body = json(['model' => $model, 'max_tokens' => $max, 'system' => $system, 'messages' => [['role' => 'user', 'content' => $content]], 'tools' => [$tool], 'tool_choice' => ['type' => 'tool', 'name' => $tool['name']]]);
  $c = curl_init(rtrim((string)cfg('ANTHROPIC_URL', 'https://api.anthropic.com'), '/') . '/v1/messages');
  curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 150, CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_HTTPHEADER => ['content-type: application/json', 'x-api-key: ' . $key, 'anthropic-version: 2023-06-01']]);
  $r = curl_exec($c); $code = (int)curl_getinfo($c, CURLINFO_HTTP_CODE);
  if ($r === false) throw new AiError('Fikk ikke kontakt med Claude', true);
  $j = json_decode((string)$r, true); $msg = (string)($j['error']['message'] ?? "feil $code");
  if ($code === 401 || $code === 403) throw new AiError('Claude avviste nøkkelen. Legg inn en ny under Innstillinger.');
  if ($code === 400 && str_contains(strtolower($msg), 'credit')) throw new AiError('Kontoen hos Anthropic er tom for kreditt.');
  if ($code === 429 || $code >= 500) throw new AiError("Claude er opptatt ($code)", true);
  if ($code !== 200) throw new AiError('Claude svarte: ' . mb_substr($msg, 0, 200));
  foreach ($j['content'] ?? [] as $part) if (($part['type'] ?? '') === 'tool_use' && is_array($part['input'] ?? null)) return [$part['input'], (int)($j['usage']['input_tokens'] ?? 0), (int)($j['usage']['output_tokens'] ?? 0)];
  throw new AiError('Claude svarte uten resultat', true);
}

/* ---------- geometry, in drawing metres ---------- */
function g_area(array $p): float { $s = 0; $n = count($p); for ($i = 0; $i < $n; $i++) { $a = $p[$i]; $b = $p[($i + 1) % $n]; $s += $a[0] * $b[1] - $b[0] * $a[1]; } return $s / 2; }
/** The room's walls in order, each with its direction, length and the normal that points into the room. */
function g_walls(array $poly): array {
  $n = count($poly); $sign = g_area($poly) >= 0 ? 1 : -1; $out = [];
  for ($i = 0; $i < $n; $i++) {
    $a = $poly[$i]; $b = $poly[($i + 1) % $n]; $dx = $b[0] - $a[0]; $dy = $b[1] - $a[1]; $len = hypot($dx, $dy); if ($len < 1e-6) continue;
    $u = [$dx / $len, $dy / $len]; $out[] = ['a' => $a, 'b' => $b, 'u' => $u, 'len' => $len, 'in' => [-$u[1] * $sign, $u[0] * $sign]];
  }
  foreach ($out as $i => &$w) $w['name'] = $i < 26 ? chr(65 + $i) : 'W' . ($i + 1);
  return $out;
}
function g_seg_dist(array $p, array $w): float { $t = max(0, min($w['len'], ($p[0] - $w['a'][0]) * $w['u'][0] + ($p[1] - $w['a'][1]) * $w['u'][1])); return hypot($p[0] - ($w['a'][0] + $w['u'][0] * $t), $p[1] - ($w['a'][1] + $w['u'][1] * $t)); }
function g_nearest(array $p, array $walls): array { $best = 0; $bd = INF; foreach ($walls as $i => $w) { $d = g_seg_dist($p, $w); if ($d < $bd) { $bd = $d; $best = $i; } } return [$best, $bd]; }
function g_inside(array $p, array $poly): bool { $c = false; $n = count($poly); for ($i = 0, $j = $n - 1; $i < $n; $j = $i++) { [$xi, $yi] = $poly[$i]; [$xj, $yj] = $poly[$j]; if (($yi > $p[1]) !== ($yj > $p[1]) && $p[0] < ($xj - $xi) * ($p[1] - $yi) / ($yj - $yi) + $xi) $c = !$c; } return $c; }
/** Which wall the camera looked at, and which walls were to its left and right. */
function g_view(object $ph, array $walls): ?array {
  $c = [(float)$ph->x, (float)$ph->y]; $h = [cos((float)$ph->heading), sin((float)$ph->heading)]; $hit = null; $ht = INF;
  foreach ($walls as $i => $w) {
    $den = $h[0] * $w['u'][1] - $h[1] * $w['u'][0]; if (abs($den) < 1e-9) continue;
    $qx = $w['a'][0] - $c[0]; $qy = $w['a'][1] - $c[1]; $t = ($qx * $w['u'][1] - $qy * $w['u'][0]) / $den; $s = ($qx * $h[1] - $qy * $h[0]) / $den;
    if ($t > 0.05 && $s >= -0.02 && $s <= $w['len'] + 0.02 && $t < $ht) { $ht = $t; $hit = $i; }
  }
  if ($hit === null) return null;
  // Seen from above in the drawing's axes, the camera's right-hand side is the heading turned a quarter clockwise.
  $right = [-$h[1], $h[0]]; $n = count($walls); $side = [];
  foreach ([($hit - 1 + $n) % $n, ($hit + 1) % $n] as $j) { $m = [($walls[$j]['a'][0] + $walls[$j]['b'][0]) / 2 - $c[0], ($walls[$j]['a'][1] + $walls[$j]['b'][1]) / 2 - $c[1]]; $side[$m[0] * $right[0] + $m[1] * $right[1] > 0 ? 'right' : 'left'] = $walls[$j]['name']; }
  return ['wall' => $walls[$hit]['name'], 'dist' => $ht, 'left' => $side['left'] ?? null, 'right' => $side['right'] ?? null];
}
function g_where(array $p, array $walls): string {
  [$i, $d] = g_nearest($p, $walls); $w = $walls[$i]; $n = count($walls);
  $t = (($p[0] - $w['a'][0]) * $w['u'][0] + ($p[1] - $w['a'][1]) * $w['u'][1]) / $w['len'];
  $pos = $t < 0.25 ? 'near corner ' . $walls[($i - 1 + $n) % $n]['name'] . '-' . $w['name'] : ($t > 0.75 ? 'near corner ' . $w['name'] . '-' . $walls[($i + 1) % $n]['name'] : 'middle');
  return $d > 0.9 ? 'free-standing, closest to wall ' . $w['name'] : "against wall {$w['name']}, $pos";
}
function room_of(object $plan, string $id): ?array { foreach ($plan->floors as $fi => $f) foreach ($f->rooms as $r) if ($r->id === $id) return [$fi, $r]; return null; }
function in_room(object $o, object $room): bool { return g_inside([(float)$o->x, (float)$o->y], $room->polygon); }

/* ---------- step 1: one room ---------- */
function ai_room_tool(): array {
  return ['name' => 'record_room', 'description' => 'Record what the photos show about this room.', 'input_schema' => ['type' => 'object', 'required' => ['room_type', 'add', 'change', 'notes'], 'properties' => [
    'room_type' => ['type' => 'string', 'enum' => array_keys(AI_ROOMS)],
    'add' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['type', 'confidence', 'photo'], 'properties' => [
      'type' => ['type' => 'string', 'enum' => array_keys(AI_ITEMS)],
      'corner' => ['type' => 'string', 'description' => 'Two neighbouring wall letters, e.g. "B-C", when the item stands in that corner.'],
      'wall' => ['type' => 'string', 'description' => 'Wall letter, when the item stands along a wall and not in a corner.'],
      'near' => ['type' => 'string', 'description' => 'Neighbouring wall letter the item is closest to, or "middle".'],
      'length_m' => ['type' => 'number'], 'confidence' => ['type' => 'number'], 'photo' => ['type' => 'integer'], 'reason' => ['type' => 'string']]]],
    'change' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'type'], 'properties' => ['id' => ['type' => 'string'], 'type' => ['type' => 'string', 'enum' => array_keys(AI_ITEMS)]]]],
    'notes' => ['type' => 'array', 'items' => ['type' => 'string']]]]];
}
function ai_system(): string {
  return 'You check floor plans for Norwegian real estate listings. The plans are made by a LiDAR scanner (Apple RoomPlan). It finds walls, doors, windows and only these objects: '
    . 'bathtub, bed, chair, dishwasher, fireplace, oven, refrigerator, sink, sofa, stairs, storage, stove, table, television, toilet, washer/dryer. '
    . 'It never finds showers, kitchen worktops or islands as such, heat pumps, water heaters, fuse boxes or chimneys, and it often gets cabinets wrong. '
    . 'Be careful and literal: only report what you can actually see. Write every text meant for people in Norwegian bokmål, short and concrete.';
}
/** Up to six photos per room, spread over the scan, with where each one looks. */
function ai_room_photos(object $plan, object $room, array $walls, array $files, int $max = 6): array {
  $l = array_values(array_filter($plan->photos ?? [], fn($p) => $p->room === $room->id && isset($files[$p->file])));
  if (count($l) > $max) $l = array_map(fn($i) => $l[intdiv($i * (count($l) - 1), $max - 1)], range(0, $max - 1));
  $out = []; foreach ($l as $ph) { $v = g_view($ph, $walls); if ($v) $out[] = [$ph, $v]; } return $out;
}
function ai_check_room(object $plan, string $roomId, array $files, callable $ask): array {
  [$fi, $room] = room_of($plan, $roomId) ?? throw new AiError('Rommet finnes ikke lenger'); $floor = $plan->floors[$fi]; $walls = g_walls($room->polygon);
  $photos = ai_room_photos($plan, $room, $walls, $files); if (!$photos) return ['room' => $roomId, 'skipped' => true];
  $lines = []; foreach ($walls as $w) {
    $on = []; foreach ($floor->openings as $o) { if (g_seg_dist([(float)$o->x, (float)$o->y], $w) < 0.25) $on[] = ($o->kind === 'window' ? 'window ' : ($o->kind === 'opening' ? 'opening ' : 'door ')) . round((float)$o->w, 2) . ' m'; }
    $lines[] = sprintf(' %s: %.2f m%s', $w['name'], $w['len'], $on ? ' – ' . implode(', ', $on) : '');
  }
  $n = count($walls); $corners = implode(', ', array_map(fn($i) => $walls[$i]['name'] . '-' . $walls[($i + 1) % $n]['name'], array_keys($walls)));
  $have = []; foreach ($floor->fixtures as $x) if (in_room($x, $room)) $have[] = " {$x->id}: " . (AI_ITEMS[$x->type][0] ?? $x->type) . ', ' . g_where([(float)$x->x, (float)$x->y], $walls);
  $content = [['type' => 'text', 'text' => "Room \"{$room->name}\" (type now: {$room->type}) on floor \"{$floor->name}\", about " . round(abs(g_area($room->polygon)), 1) . " m².\nWalls, in order round the room:\n" . implode("\n", $lines)
    . "\nCorners: $corners.\nAlready in the drawing:\n" . ($have ? implode("\n", $have) : ' nothing') . "\nPhotos, all taken inside this room:"]];
  foreach ($photos as $k => [$ph, $v]) {
    $content[] = ['type' => 'text', 'text' => sprintf('Photo %d: facing wall %s, about %.1f m away.%s%s', $k + 1, $v['wall'], $v['dist'], $v['left'] ? " Wall {$v['left']} is to the left." : '', $v['right'] ? " Wall {$v['right']} is to the right." : '')];
    $content[] = ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => 'image/jpeg', 'data' => base64_encode((string)file_get_contents($files[$ph->file]))]];
  }
  $content[] = ['type' => 'text', 'text' => "Report with record_room:\n1. room_type: the best type for this room.\n2. add: fixed interior clearly visible in the photos but missing from the drawing. Not loose furniture. "
    . "Place each item in a corner (corner \"B-C\") or along a wall (wall \"B\", near \"A\", \"C\" or \"middle\"). Use the photo directions: in a photo facing wall B with wall A to the left, things on the left side are towards corner A-B. "
    . "length_m only for items that run along a wall, like worktops and wardrobes. confidence 0-1. photo: the photo number that shows it best.\n3. change: items in the drawing with the wrong type.\n"
    . "4. notes: what the person checking the drawing should look at in this room, for example a door or window the scanner missed or a wall in the wrong place. Leave it empty when all looks right."];
  return ['room' => $roomId, 'answer' => $ask(ai_system(), $content, ai_room_tool())];
}
/** Places one item from a corner or wall description. Returns null when the description does not fit the room. */
function ai_place(object $room, string $type, ?string $corner, ?string $wall, ?string $near, ?float $len): ?array {
  $walls = g_walls($room->polygon); $idx = array_flip(array_column($walls, 'name')); $n = count($walls); $at = 'middle'; $i = null;
  if ($corner && preg_match('/^([A-Z])\W*([A-Z])$/', strtoupper(trim($corner)), $m) && isset($idx[$m[1]], $idx[$m[2]])) {
    [$p, $q] = [$idx[$m[1]], $idx[$m[2]]]; if (($p + 1) % $n === $q) $i = $p; elseif (($q + 1) % $n === $p) $i = $q; else return null;
    $at = 'end';
    // Long items in a corner run along the longer of the two walls.
    $o = ($i + 1) % $n; if (in_array($type, AI_LONG, true) && $walls[$o]['len'] > $walls[$i]['len']) { $i = $o; $at = 'start'; }
  } elseif ($wall && isset($idx[strtoupper(trim($wall))])) {
    $i = $idx[strtoupper(trim($wall))]; $nr = strtoupper(trim((string)$near));
    if (isset($idx[$nr]) && $idx[$nr] === ($i - 1 + $n) % $n) $at = 'start'; elseif (isset($idx[$nr]) && $idx[$nr] === ($i + 1) % $n) $at = 'end';
  } else return null;
  $w = $walls[$i]; [, $iw, $id] = AI_ITEMS[$type];
  if ($len && in_array($type, AI_LONG, true)) $iw = max(0.4, (float)$len); $iw = min($iw, $w['len']);
  $along = $at === 'start' ? $iw / 2 : ($at === 'end' ? $w['len'] - $iw / 2 : $w['len'] / 2);
  $angle = atan2($w['in'][1], $w['in'][0]) - M_PI / 2; $x = [cos($angle), sin($angle)];
  $f = ['id' => 'ai' . bin2hex(random_bytes(4)), 'type' => $type, 'x' => round($w['a'][0] + $w['u'][0] * $along + $w['in'][0] * $id / 2, 3), 'y' => round($w['a'][1] + $w['u'][1] * $along + $w['in'][1] * $id / 2, 3),
    'w' => round($iw, 2), 'd' => $id, 'angle' => round(atan2(sin($angle), cos($angle)), 4), 'ai' => 1];
  // The curved shower has its straight sides at the back and on the left: turn it so that corner sits in the room's corner.
  $dot = $x[0] * $w['u'][0] + $x[1] * $w['u'][1];
  if ($type === 'dusjhjorne' && (($at === 'start' && $dot < 0) || ($at !== 'start' && $dot > 0))) $f['mirror'] = true;
  return $f;
}
/** Applies a room answer to the drawing. Returns notes for the person who checks it. */
function ai_apply_room(object $plan, array $res): array {
  $found = room_of($plan, $res['room']); if (!$found || empty($res['answer'])) return [];
  [$fi, $room] = $found; $floor = $plan->floors[$fi]; $a = $res['answer']; $notes = [];
  $t = $a['room_type'] ?? null;
  if (is_string($t) && isset(AI_ROOMS[$t]) && $t !== $room->type) { $old = $room->type; $room->type = $t; if (in_array($room->name, AI_AUTO_NAMES, true)) $room->name = AI_ROOMS[$t]; $notes[] = ['room' => $room->id, 'level' => 'info', 'text' => 'Romtype endret fra ' . (AI_ROOMS[$old] ?? $old) . ' til ' . AI_ROOMS[$t] . '.']; }
  foreach ($a['change'] ?? [] as $c) foreach ($floor->fixtures as $x) if ($x->id === ($c['id'] ?? '') && isset(AI_ITEMS[$c['type'] ?? '']) && $x->type !== $c['type'] && in_room($x, $room)) {
    $notes[] = ['room' => $room->id, 'level' => 'info', 'fixture' => $x->id, 'text' => (AI_ITEMS[$x->type][0] ?? $x->type) . ' endret til ' . AI_ITEMS[$c['type']][0] . '.']; $x->type = $c['type']; $x->ai = 1;
  }
  foreach ($a['add'] ?? [] as $add) {
    $type = (string)($add['type'] ?? ''); if (!isset(AI_ITEMS[$type])) continue; $conf = (float)($add['confidence'] ?? 0);
    $dup = false; foreach ($floor->fixtures as $x) if ($x->type === $type && in_room($x, $room) && !in_array($type, AI_LONG, true)) $dup = true; if ($dup) continue;
    $where = !empty($add['corner']) ? 'i hjørnet ' . $add['corner'] : (!empty($add['wall']) ? 'langs vegg ' . $add['wall'] : '');
    $f = $conf >= 0.6 ? ai_place($room, $type, $add['corner'] ?? null, $add['wall'] ?? null, $add['near'] ?? null, isset($add['length_m']) ? (float)$add['length_m'] : null) : null;
    if ($f) { $floor->fixtures[] = (object)$f; $notes[] = ['room' => $room->id, 'level' => 'added', 'fixture' => $f['id'], 'text' => AI_ITEMS[$type][0] . " lagt til $where. Sjekk plasseringen."]; }
    else $notes[] = ['room' => $room->id, 'level' => 'check', 'text' => 'Mulig ' . mb_strtolower(AI_ITEMS[$type][0]) . " $where – ikke lagt inn, sjekk bildene."];
  }
  foreach ($a['notes'] ?? [] as $s) if (is_string($s) && trim($s) !== '') $notes[] = ['room' => $room->id, 'level' => 'check', 'text' => mb_substr(trim($s), 0, 300)];
  return $notes;
}

/* ---------- step 2: the whole drawing ---------- */
function ai_review_tool(): array {
  return ['name' => 'record_review', 'description' => 'Record the review of the whole floor plan.', 'input_schema' => ['type' => 'object', 'required' => ['issues', 'summary'], 'properties' => [
    'issues' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['severity', 'text'], 'properties' => ['severity' => ['type' => 'string', 'enum' => ['feil', 'sjekk']], 'room' => ['type' => 'string', 'description' => 'Room id, if the issue belongs to one room.'], 'text' => ['type' => 'string']]]],
    'summary' => ['type' => 'string', 'description' => 'One or two sentences in Norwegian about the state of the drawing.']]]];
}
function ai_review(object $plan, array $notes, array $files, callable $ask): array {
  $text = []; $content = []; $imgs = 0;
  foreach ($plan->floors as $f) {
    $text[] = "Floor \"{$f->name}\":";
    foreach ($f->rooms as $r) {
      $walls = g_walls($r->polygon); $doors = 0; $wins = 0;
      foreach ($f->openings as $o) foreach ($walls as $w) if (g_seg_dist([(float)$o->x, (float)$o->y], $w) < 0.25) { if ($o->kind === 'window') $wins++; else $doors++; break; }
      $items = []; foreach ($f->fixtures as $x) if (in_room($x, $r)) $items[] = (AI_ITEMS[$x->type][0] ?? $x->type) . (!empty($x->ai) ? ' (added by Claude)' : '');
      $text[] = sprintf(' - %s "%s" (%s): %.1f m², %d walls, %d doors/openings, %d windows. Items: %s', $r->id, $r->name, $r->type, abs(g_area($r->polygon)), count($walls), $doors, $wins, $items ? implode(', ', $items) : 'none');
    }
  }
  foreach ($plan->warnings ?? [] as $w) if (is_string($w)) $text[] = "Scanner warning: $w";
  foreach ($notes as $n) $text[] = "Room check note ({$n['room']}): {$n['text']}";
  $content[] = ['type' => 'text', 'text' => "The whole floor plan after the room checks:\n" . implode("\n", $text) . "\n\nOne photo per room follows."];
  foreach ($plan->floors as $f) foreach ($f->rooms as $r) {
    if ($imgs >= 20) break 2; $l = array_values(array_filter($plan->photos ?? [], fn($p) => $p->room === $r->id && isset($files[$p->file]))); if (!$l) continue;
    $ph = $l[intdiv(count($l), 2)]; $v = g_view($ph, g_walls($r->polygon)); $imgs++;
    $content[] = ['type' => 'text', 'text' => "Room {$r->id} \"{$r->name}\"" . ($v ? ", facing wall {$v['wall']}" : '') . ':'];
    $content[] = ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => 'image/jpeg', 'data' => base64_encode((string)file_get_contents($files[$ph->file]))]];
  }
  $content[] = ['type' => 'text', 'text' => "Review the drawing for a real estate listing. List with record_review what a person must fix (\"feil\") or should look at (\"sjekk\"): rooms with an unlikely type or name, "
    . "bathrooms without shower or bathtub, kitchens without worktop, rooms without doors, missing windows that the photos show, rooms that look too small or too large, anything that contradicts the photos. "
    . "Do not repeat the room check notes unless you have something to add. Keep each text short."];
  return $ask(ai_system(), $content, ai_review_tool());
}

/* ---------- the work list ---------- */
/** Called when a drawing is ready. Starts Claude's checks, or sends the drawing straight to the person who checks it. */
function ai_start(Store $db, array $org, string $id): void {
  $p = $db->project($org['id'], $id); $plan = json_decode((string)$p['plan']);
  if (!ai_ready($org) || !$plan) { $db->setState($id, 'review', (int)$org['ai_on'] ? 'off' : '', ['notes' => [], 'issues' => []]); notify($org, $db->project($org['id'], $id), 'project.status'); return; }
  $todo = []; foreach ($plan->floors as $f) foreach ($f->rooms as $r) if (array_filter($plan->photos ?? [], fn($x) => $x->room === $r->id)) $todo[] = $r->id;
  $db->setState($id, 'processing', 'rooms', ['todo' => $todo, 'total' => count($todo), 'notes' => [], 'issues' => [], 'usage' => ['in' => 0, 'out' => 0, 'usd' => 0], 'model' => ai_model($org), 'started' => now(), 'tries' => 0]);
  notify($org, $db->project($org['id'], $id), 'project.status');
}
/** Does Claude's work on one project until it is done or the time is up. Safe to call from several places at once. */
function ai_work(Store $db, array $org, string $id, float $until): array {
  if (!$db->lock($id)) return ai_progress($db->project($org['id'], $id)) + ['busy' => true];
  try {
    for (;;) {
      $p = $db->project($org['id'], $id); $info = json_decode((string)$p['ai'], true) ?: []; $state = (string)$p['ai_state'];
      if (!in_array($state, ['rooms', 'review'], true) || microtime(true) > $until) break;
      if (!empty($info['next']) && $info['next'] > time()) break;
      $key = ai_open($org['ai_key']); if (!$key || !(int)$org['ai_on']) { $db->setState($id, (int)$p['edited'] ? $p['status'] : 'review', 'off', $info); break; }
      $model = ai_model($org); $files = []; foreach ($db->files($id, 'photo') as $f) $files[$f['name']] = Store::path($f['id']);
      $ask = function (string $sys, array $content, array $tool) use ($key, $model, $db, $org, $id, &$info) {
        [$ans, $in, $out] = claude($key, $model, $sys, $content, $tool); [, $pi, $po] = AI_MODELS[$model];
        $usd = ($in * $pi + $out * $po) / 1e6; $db->usage($org['id'], $id, $model, $in, $out, $usd);
        $info['usage'] ??= ['in' => 0, 'out' => 0, 'usd' => 0]; $info['usage']['in'] += $in; $info['usage']['out'] += $out; $info['usage']['usd'] = round($info['usage']['usd'] + $usd, 4); return $ans;
      };
      $plan = json_decode((string)$p['plan']);
      try {
        if ($state === 'rooms' && !empty($info['todo'])) {
          $res = ai_check_room($plan, $info['todo'][0], $files, $ask); $notes = ai_apply_room($plan, $res);
          if ($notes && !$db->savePlanByAi($id, json($plan), is_array($plan->warnings ?? null) ? count($plan->warnings) : 0, (int)$p['rev'])) { $db->setState($id, $p['status'], 'stopped', $info + ['stopped' => 'Tegningen ble redigert mens Claude arbeidet.']); break; }
          array_shift($info['todo']); $info['notes'] = array_merge($info['notes'] ?? [], $notes); $info['tries'] = 0; unset($info['next'], $info['error']);
          $db->setState($id, 'processing', $info['todo'] ? 'rooms' : 'review', $info);
        } elseif ($state === 'rooms') { $db->setState($id, 'processing', 'review', $info); }
        else {
          $r = ai_review($plan, $info['notes'] ?? [], $files, $ask);
          foreach ($r['issues'] ?? [] as $x) if (is_string($x['text'] ?? null)) $info['issues'][] = ['room' => is_string($x['room'] ?? null) ? $x['room'] : null, 'level' => ($x['severity'] ?? '') === 'feil' ? 'error' : 'check', 'text' => mb_substr($x['text'], 0, 300)];
          $info['summary'] = mb_substr((string)($r['summary'] ?? ''), 0, 400); $info['finished'] = now(); unset($info['next'], $info['error']);
          $fresh = $db->project($org['id'], $id); $db->setState($id, (int)$fresh['edited'] ? $fresh['status'] : 'review', 'done', $info);
          notify($org, $db->project($org['id'], $id), 'project.status'); break;
        }
      } catch (AiError $e) {
        $info['tries'] = ($info['tries'] ?? 0) + 1; $info['error'] = $e->getMessage();
        if ($e->retry && $info['tries'] < 5) { $info['next'] = time() + min(600, (int)cfg('AI_BACKOFF', 15) * 2 ** $info['tries']); $db->setState($id, 'processing', $state, $info); break; }
        if ($state === 'rooms' && $e->retry) { $info['notes'][] = ['room' => array_shift($info['todo']), 'level' => 'check', 'text' => 'Claude fikk ikke sjekket dette rommet.']; $info['tries'] = 0; unset($info['next']); $db->setState($id, 'processing', 'rooms', $info); continue; }
        $db->setState($id, 'review', 'failed', $info); notify($org, $db->project($org['id'], $id), 'project.status'); break;
      }
    }
  } finally { $db->unlock($id); }
  return ai_progress($db->project($org['id'], $id));
}
function ai_progress(array $p): array {
  $i = json_decode((string)$p['ai'], true) ?: [];
  return ['status' => $p['status'], 'ai_state' => (string)$p['ai_state'], 'total' => (int)($i['total'] ?? 0), 'left' => count($i['todo'] ?? []), 'error' => $i['error'] ?? null, 'next' => $i['next'] ?? null];
}
/** For a scheduled call: works on the oldest waiting projects until the time is up. */
function ai_tick(Store $db, float $until): int {
  $n = 0;
  foreach ($db->q("SELECT id, org FROM ps_projects WHERE ai_state IN ('rooms','review') ORDER BY updated LIMIT 20") as $r) {
    if (microtime(true) > $until) break; $org = $db->org($r['org']); if (!$org) continue; $res = ai_work($db, $org, $r['id'], $until); if (empty($res['busy'])) $n++;
  }
  return $n;
}
