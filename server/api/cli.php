<?php
// Over SSH: php api/cli.php add-client "Company" [name@example.no]
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/lib.php'; require __DIR__ . '/store.php';
if (($argv[1] ?? '') !== 'add-client' || empty($argv[2])) { fwrite(STDERR, "Bruk: php api/cli.php add-client \"Navn\" [e-post]\n"); exit(1); }
$db = new Store(); echo rtrim((string)cfg('BASE_URL', ''), '/') . '/#/invitasjon/' . $db->invite($db->addOrg($argv[2]), isset($argv[3]) ? mb_strtolower($argv[3]) : null) . "\n";
