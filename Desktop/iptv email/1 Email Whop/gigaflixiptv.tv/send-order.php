<?php
// Entrypoint for hosts where the web root is the project root.
// This forwards requests to the actual implementation in /public.

require __DIR__ . '/public/send-order.php';

