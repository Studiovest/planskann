<?php
// Local test server: php -S 127.0.0.1:8080 -t server server/dev.php
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (str_starts_with($p, '/api/v1/')) { require __DIR__ . '/api/index.php'; return true; }
if ($p === '/') { header('Content-Type: text/html; charset=utf-8'); readfile(__DIR__ . '/index.html'); return true; }
http_response_code(404); echo 'Finnes ikke'; return true;
