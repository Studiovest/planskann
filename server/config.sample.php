<?php
// Copy to api/config.php and fill in. Never put the real file in git.
return [
  // Leave DB_PASSWORD empty to enter it at /#/oppsett instead. It is then stored in api/secret.php.
  'DB_HOST' => '', 'DB_NAME' => '', 'DB_USER' => '', 'DB_PASSWORD' => '',
  'BASE_URL' => 'https://plan.example.no',
  // Folder for photos and finished files. Best placed outside the web folder.
  'DATA_DIR' => __DIR__ . '/data',
  'PHOTO_DAYS' => 30,
  // Only needed when DB_PASSWORD is filled in here. A long random text, used once to create the first company and user at /#/oppsett. Remove it afterwards.
  'SETUP_KEY' => '',
];
