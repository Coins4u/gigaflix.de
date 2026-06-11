<?php
/**
 * Order emails via SMTP (Hostinger hPanel–compatible: 465 SSL or 587 STARTTLS).
 *
 * Configuration (choose one):
 * 1) Environment variables: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SECURE, FROM_EMAIL, ADMIN_EMAIL
 * 2) Optional file outside web root: ../send-order.config.php returning an array with those keys
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
    http_response_code(204);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

function json_error(int $code, string $message): void {
    http_response_code($code);
    echo json_encode(['error' => $message]);
    exit;
}

function safe_trim($s): string {
    return trim((string)($s ?? ''));
}

function is_email(string $s): bool {
    return (bool)preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/', $s);
}

function escape_html(string $s): string {
    return htmlspecialchars($s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

/** @return array{countryToLocale: array<string, string>, strings: array<string, array<string, string>>} */
function order_email_i18n_data(): array {
    static $data = null;
    if ($data !== null) {
        return $data;
    }
    $path = __DIR__ . DIRECTORY_SEPARATOR . 'order-email-i18n.php';
    if (!is_readable($path)) {
        throw new RuntimeException('Missing email translations: order-email-i18n.php');
    }
    $loaded = require $path;
    if (!is_array($loaded)) {
        throw new RuntimeException('Invalid email translations file');
    }
    $data = $loaded;
    return $data;
}

function order_email_locale_for_country(string $country): string {
    $key = mb_strtolower(trim($country), 'UTF-8');
    if ($key === '') {
        return 'en';
    }
    $map = order_email_i18n_data()['countryToLocale'] ?? [];
    return $map[$key] ?? 'en';
}

/** @return array<string, string> */
function order_email_strings(string $locale): array {
    $tables = order_email_i18n_data()['strings'] ?? [];
    if (isset($tables[$locale])) {
        return $tables[$locale];
    }
    return $tables['en'] ?? [];
}

function strip_email_html(string $s): string {
    $s = preg_replace('/<br\s*\/?>/i', "\n", $s);
    $s = strip_tags($s);
    return html_entity_decode($s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function normalize_array($a): array {
    if (!is_array($a)) {
        return [];
    }
    return array_values(array_filter(array_map('safe_trim', $a)));
}

function pick_cfg(string $key, $default = null) {
    static $fileCfg = null;
    if ($fileCfg === null) {
        $fileCfg = [];
        $path = dirname(__DIR__) . '/send-order.config.php';
        if (is_readable($path)) {
            $loaded = require $path;
            if (is_array($loaded)) {
                $fileCfg = $loaded;
            }
        }
    }
    if (array_key_exists($key, $fileCfg) && $fileCfg[$key] !== '' && $fileCfg[$key] !== null) {
        return $fileCfg[$key];
    }
    $env = getenv($key);
    if ($env !== false && $env !== '') {
        return $env;
    }
    return $default;
}

function extract_address(string $from): string {
    if (preg_match('/<([^>]+)>/', $from, $m)) {
        return trim($m[1]);
    }
    return trim($from);
}

function mime_encode_header(string $s): string {
    if (function_exists('mb_encode_mimeheader')) {
        return mb_encode_mimeheader($s, 'UTF-8', 'B', "\r\n");
    }
    return '=?UTF-8?B?' . base64_encode($s) . '?=';
}

function b64_body(string $s): string {
    return chunk_split(base64_encode($s), 76, "\r\n");
}

function smtp_read($fp): string {
    $buf = '';
    while (($line = fgets($fp, 8192)) !== false) {
        $buf .= $line;
        if (strlen($line) >= 4 && $line[3] === ' ') {
            break;
        }
    }
    return $buf;
}

function smtp_expect(string $response, array $codes): void {
    $code = (int)substr($response, 0, 3);
    if (!in_array($code, $codes, true)) {
        throw new RuntimeException('SMTP: ' . trim($response));
    }
}

function smtp_cmd($fp, string $cmd, array $codes): void {
    fwrite($fp, $cmd . "\r\n");
    $r = smtp_read($fp);
    smtp_expect($r, $codes);
}

function smtp_connect_ctx(bool $insecureTls): array {
    return [
        'ssl' => [
            'verify_peer' => !$insecureTls,
            'verify_peer_name' => !$insecureTls,
            'allow_self_signed' => $insecureTls,
        ],
    ];
}

/**
 * @return resource
 */
function smtp_open(string $host, int $port, bool $ssl, bool $startTls, bool $insecureTls) {
    $ctx = stream_context_create(smtp_connect_ctx($insecureTls));
    if ($ssl || $port === 465) {
        $remote = 'ssl://' . $host . ':' . $port;
    } else {
        $remote = 'tcp://' . $host . ':' . $port;
    }
    $fp = @stream_socket_client($remote, $errno, $errstr, 30, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) {
        throw new RuntimeException('SMTP connect failed: ' . $errstr);
    }
    stream_set_timeout($fp, 30);
    $greet = smtp_read($fp);
    smtp_expect($greet, [220]);

    $ehloHost = 'localhost';
    if (preg_match('/@([a-zA-Z0-9.-]+)/', pick_cfg('FROM_EMAIL', 'user@localhost') ?? '', $m)) {
        $ehloHost = $m[1];
    }

    smtp_cmd($fp, 'EHLO ' . $ehloHost, [250]);

    if ($startTls && !$ssl && $port !== 465) {
        smtp_cmd($fp, 'STARTTLS', [220]);
        $cryptoOk = @stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT);
        if ($cryptoOk !== true) {
            throw new RuntimeException('SMTP STARTTLS failed');
        }
        smtp_cmd($fp, 'EHLO ' . $ehloHost, [250]);
    }

    $user = (string)pick_cfg('SMTP_USER', '');
    $pass = (string)pick_cfg('SMTP_PASS', '');
    smtp_cmd($fp, 'AUTH LOGIN', [334]);
    smtp_cmd($fp, base64_encode($user), [334]);
    smtp_cmd($fp, base64_encode($pass), [235]);

    return $fp;
}

function smtp_send_message($fp, string $envelopeFrom, string $to, string $rawHeaders, string $body): void {
    smtp_cmd($fp, 'MAIL FROM:<' . extract_address($envelopeFrom) . '>', [250]);
    smtp_cmd($fp, 'RCPT TO:<' . extract_address($to) . '>', [250, 251]);
    smtp_cmd($fp, 'DATA', [354]);
    $payload = $rawHeaders . "\r\n\r\n" . $body;
    $payload = preg_replace('/^\./m', '..', $payload);
    fwrite($fp, $payload . "\r\n.\r\n");
    $r = smtp_read($fp);
    smtp_expect($r, [250]);
}

function build_buyer_html(string $lang, string $fullName, string $tierName, string $price, array $packageDetails, string $sellAppLink): string {
    $t = order_email_strings($lang);
    $safeName = escape_html($fullName);
    $safeTier = escape_html($tierName);
    $safePrice = escape_html($price !== '' ? $price : '—');
    $safeLink = escape_html($sellAppLink);

    $detailsHtml = $packageDetails !== []
        ? '<ul style="margin:10px 0 0; padding:0 0 0 18px; color:#334155; font-size:14px; line-height:1.5;">'
        . implode('', array_map(static function (string $d): string {
            return '<li style="margin:5px 0;">' . escape_html($d) . '</li>';
        }, $packageDetails))
        . '</ul>'
        : '';

    $hello = escape_html($t['hello']);
    $headerKicker = escape_html($t['header_kicker']);
    $headerTitle = escape_html($t['header_title']);
    $headerSub = escape_html($t['header_sub']);
    $payKicker = escape_html($t['pay_kicker']);
    $payTitle = escape_html($t['pay_title']);
    $secCta = escape_html($t['sec_cta']);
    $ctaBtn = escape_html($t['cta_btn']);
    $secSteps = escape_html($t['sec_steps']);
    $secNotes = escape_html($t['sec_notes']);
    $noteDelT = escape_html($t['note_del_t']);
    $noteComT = escape_html($t['note_com_t']);
    $noteSupT = escape_html($t['note_sup_t']);
    $ignore = escape_html($t['ignore']);

    $body = trim(<<<HTML
  <div style="font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif; background:#0f172a; padding:24px 12px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; border:1px solid #cbd5e1; box-shadow:0 4px 24px rgba(15,23,42,0.12);">
      <div style="padding:22px 24px; background:linear-gradient(135deg,#0d9488 0%,#0f766e 45%,#115e59 100%); color:#ecfdf5;">
        <div style="font-size:11px; font-weight:700; letter-spacing:0.08em; text-transform:uppercase; opacity:0.95;">{$headerKicker}</div>
        <div style="margin-top:8px; font-size:20px; font-weight:800; line-height:1.25;">{$headerTitle}</div>
        <div style="margin-top:8px; font-size:14px; line-height:1.5; opacity:0.95;">{$headerSub}</div>
      </div>

      <div style="padding:22px 24px; color:#0f172a;">
        <p style="margin:0 0 14px; font-size:15px; line-height:1.55;">{$hello} <strong>{$safeName}</strong>,</p>
        <p style="margin:0 0 18px; font-size:15px; line-height:1.55; color:#334155;">
          {$t['intro']}
        </p>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin:0 0 22px;">
          <tr>
            <td style="border:1px solid #e2e8f0; background:#f8fafc; border-radius:14px; padding:16px 18px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                <tr>
                  <td style="font-weight:800; font-size:15px; color:#0f172a; padding:0 8px 0 0;">{$safeTier}</td>
                  <td align="right" style="font-weight:800; font-size:16px; color:#b45309; white-space:nowrap;">{$safePrice}</td>
                </tr>
              </table>
              {$detailsHtml}
            </td>
          </tr>
        </table>

        <div style="border:2px solid #0d9488; border-radius:14px; overflow:hidden; margin:0 0 20px;">
          <div style="background:linear-gradient(90deg,#ccfbf1,#ecfeff); padding:12px 16px; border-bottom:1px solid #99f6e4;">
            <div style="font-size:12px; font-weight:800; letter-spacing:0.06em; text-transform:uppercase; color:#115e59;">{$payKicker}</div>
            <div style="margin-top:4px; font-size:16px; font-weight:800; color:#0f172a;">{$payTitle}</div>
          </div>
          <div style="padding:18px 16px 20px; background:#ffffff;">
            <div style="margin:0 0 14px; font-size:13px; font-weight:700; color:#0f766e;">{$secCta}</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin:0 0 22px;">
              <tr>
                <td align="center" style="background:linear-gradient(180deg,#f0fdfa,#ffffff); border:1px dashed #2dd4bf; border-radius:12px; padding:20px 16px;">
                  <a href="{$safeLink}" style="display:inline-block; text-decoration:none; background:linear-gradient(180deg,#0d9488,#0f766e); color:#ffffff; padding:16px 28px; border-radius:10px; font-weight:800; font-size:15px; line-height:1.35; text-align:center; border:2px solid #0f766e; box-shadow:0 4px 14px rgba(13,148,136,0.35);">
                    {$ctaBtn}
                  </a>
                  <div style="margin-top:12px; font-size:12px; color:#475569; line-height:1.45;">{$t['cta_hint']}</div>
                </td>
              </tr>
            </table>

            <div style="margin:0 0 10px; font-size:13px; font-weight:700; color:#0f766e;">{$secSteps}</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin:0 0 8px;">
              <tr>
                <td style="vertical-align:top; width:36px; padding:10px 0;">
                  <div style="width:28px; height:28px; border-radius:999px; background:#0d9488; color:#fff; font-weight:800; font-size:14px; line-height:28px; text-align:center;">1</div>
                </td>
                <td style="padding:10px 0 10px 4px; font-size:14px; line-height:1.55; color:#334155;">
                  {$t['step1']}
                </td>
              </tr>
              <tr>
                <td style="vertical-align:top; width:36px; padding:10px 0;">
                  <div style="width:28px; height:28px; border-radius:999px; background:#0d9488; color:#fff; font-weight:800; font-size:14px; line-height:28px; text-align:center;">2</div>
                </td>
                <td style="padding:10px 0 10px 4px; font-size:14px; line-height:1.55; color:#334155;">
                  {$t['step2']}
                </td>
              </tr>
              <tr>
                <td style="vertical-align:top; width:36px; padding:10px 0;">
                  <div style="width:28px; height:28px; border-radius:999px; background:#0d9488; color:#fff; font-weight:800; font-size:14px; line-height:28px; text-align:center;">3</div>
                </td>
                <td style="padding:10px 0 10px 4px; font-size:14px; line-height:1.55; color:#334155;">
                  {$t['step3']}
                </td>
              </tr>
            </table>

            <div style="margin:18px 0 10px; font-size:13px; font-weight:700; color:#b45309;">{$secNotes}</div>

            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin:0 0 10px;">
              <tr>
                <td style="background:#ecfdf5; border-left:4px solid #16a34a; border-radius:0 10px 10px 0; padding:14px 16px;">
                  <div style="font-size:12px; font-weight:800; color:#166534; text-transform:uppercase; letter-spacing:0.04em;">{$noteDelT}</div>
                  <div style="margin-top:6px; font-size:14px; line-height:1.55; color:#14532d;">
                    {$t['note_del_b']}
                  </div>
                </td>
              </tr>
            </table>

            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin:0 0 10px;">
              <tr>
                <td style="background:#fffbeb; border-left:4px solid #f59e0b; border-radius:0 10px 10px 0; padding:14px 16px;">
                  <div style="font-size:12px; font-weight:800; color:#b45309; text-transform:uppercase; letter-spacing:0.04em;">{$noteComT}</div>
                  <div style="margin-top:6px; font-size:14px; line-height:1.55; color:#78350f;">
                    {$t['note_com_b']}
                  </div>
                </td>
              </tr>
            </table>

            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin:0 0 6px;">
              <tr>
                <td style="background:#eff6ff; border-left:4px solid #2563eb; border-radius:0 10px 10px 0; padding:14px 16px;">
                  <div style="font-size:12px; font-weight:800; color:#1d4ed8; text-transform:uppercase; letter-spacing:0.04em;">{$noteSupT}</div>
                  <div style="margin-top:6px; font-size:14px; line-height:1.55; color:#1e3a8a;">
                    {$t['note_sup_b']}
                  </div>
                </td>
              </tr>
            </table>

            <div style="margin-top:14px; padding:12px 14px; background:#fef2f2; border:1px solid #fecaca; border-radius:10px; font-size:13px; line-height:1.5; color:#991b1b;">
              {$t['email_tip']}
            </div>
          </div>
        </div>

        <p style="margin:0; font-size:14px; line-height:1.55; color:#334155;">{$t['closing']}</p>
      </div>
    </div>
    <div style="max-width:640px; margin:12px auto 0; text-align:center; color:#94a3b8; font-size:12px;">{$ignore}</div>
  </div>
HTML);

    return '<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body style="margin:0;">
' . $body . '
  </body>
</html>';
}

function build_buyer_text(string $lang, string $fullName, string $tierName, string $price, array $packageDetails, string $sellAppLink): string {
    $t = order_email_strings($lang);
    $p = $price !== '' ? $price : '—';
    $details = $packageDetails !== [] ? "\n- " . implode("\n- ", $packageDetails) : '';

    $lines = [
        $t['hello'] . ' ' . $fullName . ',',
        '',
        strip_email_html($t['intro']),
        '',
        $tierName . ' — ' . $p . $details,
        '',
        $t['pay_title'],
        $t['cta_btn'] . ':',
        $sellAppLink,
        '',
        strip_email_html($t['step1']),
        strip_email_html($t['step2']),
        strip_email_html($t['step3']),
        '',
        $t['note_del_t'] . ': ' . strip_email_html($t['note_del_b']),
        $t['note_com_t'] . ': ' . strip_email_html($t['note_com_b']),
        $t['note_sup_t'] . ': ' . strip_email_html($t['note_sup_b']),
        '',
        strip_email_html($t['email_tip']),
        '',
        strip_email_html($t['closing']),
        '',
        $t['ignore'],
    ];

    return implode("\n", array_filter($lines, static function ($line) {
        return $line !== '';
    }));
}

function build_admin_text(string $fullName, string $email, string $country, string $tierName): string {
    return implode("\n", [
        'A user has filled the order form.',
        'Name: ' . $fullName,
        'Email: ' . $email,
        'Country: ' . $country,
        'Tier Selected: ' . $tierName,
        'Status: Secure link has been sent to the buyer.',
    ]);
}

/**
 * @return array{boundary:string, body:string}
 */
function build_multipart(string $text, string $html): array {
    $b = '----=_Part_' . bin2hex(random_bytes(12));
    $t = b64_body($text);
    $h = b64_body($html);

    // IMPORTANT: Do NOT include MIME headers here; those must be in the message headers.
    $body = ''
        . '--' . $b . "\r\n"
        . "Content-Type: text/plain; charset=UTF-8\r\n"
        . "Content-Transfer-Encoding: base64\r\n\r\n"
        . $t
        . "\r\n"
        . '--' . $b . "\r\n"
        . "Content-Type: text/html; charset=UTF-8\r\n"
        . "Content-Transfer-Encoding: base64\r\n\r\n"
        . $h
        . "\r\n"
        . '--' . $b . "--\r\n";

    return ['boundary' => $b, 'body' => $body];
}

try {
    $raw = file_get_contents('php://input');
    $body = json_decode($raw, true);
    if (!is_array($body)) {
        json_error(400, 'Invalid JSON body.');
    }

    $fullName = safe_trim($body['fullName'] ?? '');
    $email = safe_trim($body['email'] ?? '');
    $country = safe_trim($body['country'] ?? '');
    $tierName = safe_trim($body['tierName'] ?? '');
    $price = safe_trim($body['price'] ?? '');
    $packageDetails = normalize_array($body['packageDetails'] ?? []);
    $sellAppLink = safe_trim($body['sellAppLink'] ?? '');

    if (strlen($fullName) < 2) {
        json_error(400, 'Full Name is required.');
    }
    if ($email === '' || !is_email($email)) {
        json_error(400, 'A valid email address is required.');
    }
    if ($country === '') {
        json_error(400, 'Country is required.');
    }
    if ($tierName === '') {
        json_error(400, 'Tier name is required.');
    }
    if ($sellAppLink === '' || !preg_match('#^https?://#i', $sellAppLink)) {
        json_error(400, 'A valid secure checkout link is required.');
    }

    $smtpHost = pick_cfg('SMTP_HOST', null);
    $smtpPort = (int)pick_cfg('SMTP_PORT', '587');
    $smtpUser = pick_cfg('SMTP_USER', null);
    $smtpPass = pick_cfg('SMTP_PASS', null);
    $smtpSecureStr = strtolower((string)pick_cfg('SMTP_SECURE', $smtpPort === 465 ? 'true' : 'false'));
    $smtpSecure = $smtpSecureStr === 'true' || $smtpSecureStr === '1' || $smtpSecureStr === 'yes';
    $fromEmail = pick_cfg('FROM_EMAIL', $smtpUser ?: 'support@gigaflixiptv.tv');
    $adminEmail = pick_cfg('ADMIN_EMAIL', null);

    if (!$smtpHost || !$smtpUser || !$smtpPass) {
        json_error(500, 'SMTP is not configured on the server.');
    }
    if (!$adminEmail || !is_email(extract_address((string)$adminEmail))) {
        json_error(500, 'Admin email is not configured on the server.');
    }

    $insecureTls = strtolower((string)pick_cfg('SMTP_TLS_INSECURE', '0')) === '1';

    // Match typical Nodemailer / Hostinger behaviour: 465 = TLS wrapper, 587 = STARTTLS
    if ($smtpPort === 465) {
        $ssl = true;
        $startTls = false;
    } elseif ($smtpPort === 587) {
        $ssl = false;
        $startTls = true;
    } else {
        $ssl = (bool)$smtpSecure;
        $startTls = false;
    }

    $fp = smtp_open((string)$smtpHost, $smtpPort, $ssl, $startTls, $insecureTls);

    $buyerLang = order_email_locale_for_country($country);
    $buyerStrings = order_email_strings($buyerLang);
    $buyerSubject = $buyerStrings['subject_prefix'] . $tierName;
    $adminSubject = 'NEW FORM FILLED: ' . $tierName . ' - ' . $fullName;

    $buyerHtml = build_buyer_html($buyerLang, $fullName, $tierName, $price, $packageDetails, $sellAppLink);
    $buyerText = build_buyer_text($buyerLang, $fullName, $tierName, $price, $packageDetails, $sellAppLink);

    $buyerMultipart = build_multipart($buyerText, $buyerHtml);

    $buyerHeaders = 'From: ' . $fromEmail . "\r\n"
        . 'To: ' . $email . "\r\n"
        . 'Subject: ' . mime_encode_header($buyerSubject) . "\r\n"
        . "Content-Language: en\r\n"
        . "MIME-Version: 1.0\r\n"
        . 'Content-Type: multipart/alternative; boundary="' . $buyerMultipart['boundary'] . "\"\r\n";

    smtp_send_message($fp, (string)$fromEmail, $email, $buyerHeaders, $buyerMultipart['body']);

    smtp_cmd($fp, 'RSET', [250]);

    $adminBody = b64_body(build_admin_text($fullName, $email, $country, $tierName));
    $adminHeaders = 'From: ' . $fromEmail . "\r\n"
        . 'To: ' . $adminEmail . "\r\n"
        . 'Subject: ' . mime_encode_header($adminSubject) . "\r\n"
        . "MIME-Version: 1.0\r\n"
        . "Content-Type: text/plain; charset=UTF-8\r\n"
        . "Content-Transfer-Encoding: base64\r\n";

    smtp_send_message($fp, (string)$fromEmail, (string)$adminEmail, $adminHeaders, $adminBody);

    smtp_cmd($fp, 'QUIT', [221]);
    fclose($fp);

    echo json_encode(['ok' => true]);
} catch (Throwable $e) {
    error_log('send-order.php: ' . $e->getMessage());
    json_error(500, 'Failed to send email. Please try again later.');
}
