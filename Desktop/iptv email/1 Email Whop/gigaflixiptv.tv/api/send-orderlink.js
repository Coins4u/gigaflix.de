const nodemailer = require('nodemailer');

function pickEnv(name, fallback) {
  const v = process.env[name];
  return (v == null || String(v).trim() === '') ? fallback : String(v);
}

function safeTrim(s) {
  return String(s ?? '').trim();
}

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeArray(a) {
  if (!Array.isArray(a)) return [];
  return a.map(x => safeTrim(x)).filter(Boolean);
}

function buildBuyerHtml({ fullName, tierName, price, packageDetails, sellAppLink }) {
  const detailsLis = packageDetails.map(d => `<li style="margin:6px 0;color:#2b2b2b">${escapeHtml(d)}</li>`).join('');
  const safeLink = escapeHtml(sellAppLink);

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body style="margin:0;background:#f4f4f7;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;">
    <div style="max-width:720px;margin:0 auto;padding:28px 16px;">
      <div style="background:#0b0b10;border-radius:18px;padding:22px 22px 18px;color:#fff;">
        <div style="font-weight:800;font-size:18px;letter-spacing:.3px;">Secure Checkout</div>
        <div style="opacity:.8;margin-top:6px;">Complete your order safely in seconds</div>
      </div>

      <div style="background:#ffffff;border-radius:18px;margin-top:14px;padding:22px;border:1px solid #e7e7ef;">
        <p style="margin:0 0 10px;font-size:16px;color:#1c1c1f;">
          Hello <strong>${escapeHtml(fullName)}</strong>,
        </p>
        <p style="margin:0 0 14px;color:#333;font-size:15px;line-height:1.6;">
          Thank you for your request. To complete your purchase safely, please use our secure checkout link below.
        </p>

        <div style="background:#f7f7fb;border:1px solid #ececf4;border-radius:14px;padding:14px 16px;">
          <div style="font-weight:800;color:#1c1c1f;font-size:14px;margin-bottom:10px;">Order details</div>
          <table style="width:100%;border-collapse:collapse;font-size:14px;">
            <tr>
              <td style="padding:6px 0;color:#666;">Package</td>
              <td style="padding:6px 0;color:#111;text-align:right;font-weight:700;">${escapeHtml(tierName)}</td>
            </tr>
            <tr>
              <td style="padding:6px 0;color:#666;">Price</td>
              <td style="padding:6px 0;color:#111;text-align:right;font-weight:700;">${escapeHtml(price || '—')}</td>
            </tr>
          </table>
          ${packageDetails.length ? `
            <div style="margin-top:10px;color:#666;font-size:13px;font-weight:700;">What’s included</div>
            <ul style="margin:8px 0 0;padding-left:18px;">
              ${detailsLis}
            </ul>
          ` : ''}
        </div>

        <div style="text-align:center;margin:18px 0 12px;">
          <a href="${safeLink}" style="display:inline-block;background:#9C27B0;color:#fff;text-decoration:none;padding:14px 18px;border-radius:14px;font-weight:800;">
            Secure checkout via PayPal
          </a>
        </div>

        <p style="margin:0;color:#555;font-size:13.5px;line-height:1.6;">
          Note: After completing the payment, please check your Spam folder as well, as your order details might end up there.
        </p>

        <p style="margin:16px 0 0;color:#333;font-size:14px;">
          Best regards,<br/>Support Team
        </p>
      </div>

      <div style="text-align:center;color:#8a8aa0;font-size:12px;margin-top:14px;">
        If you didn’t request this, you can ignore this email.
      </div>
    </div>
  </body>
</html>`;
}

function buildBuyerText({ fullName, tierName, price, packageDetails, sellAppLink }) {
  const details = packageDetails.length ? `\nIncludes:\n- ${packageDetails.join('\n- ')}\n` : '';
  return [
    `Hello ${fullName},`,
    '',
    'Thank you for your request. To complete your purchase safely, please use our secure checkout link below:',
    sellAppLink,
    '',
    `Order details:`,
    `- Package: ${tierName}`,
    `- Price: ${price || '—'}`,
    details.trimEnd(),
    '',
    'Note: After completing the payment, please check your Spam folder as well, as your order details might end up there.',
    '',
    'Best regards,',
    'Support Team'
  ].filter(Boolean).join('\n');
}

function buildAdminText({ fullName, email, country, tierName }) {
  return [
    'A user has filled the order form.',
    `Name: ${fullName}`,
    `Email: ${email}`,
    `Country: ${country}`,
    `Tier Selected: ${tierName}`,
    'Status: Secure link has been sent to the buyer.'
  ].join('\n');
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }

  try {
    const body = req.body || {};
    const fullName = safeTrim(body.fullName);
    const email = safeTrim(body.email);
    const country = safeTrim(body.country);
    const tierName = safeTrim(body.tierName);
    const price = safeTrim(body.price);
    const packageDetails = normalizeArray(body.packageDetails);
    const sellAppLink = safeTrim(body.sellAppLink);

    if (!fullName || fullName.length < 2) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Full Name is required.' }));
    }
    if (!email || !isEmail(email)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'A valid email address is required.' }));
    }
    if (!country) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Country is required.' }));
    }
    if (!tierName) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Tier name is required.' }));
    }
    if (!sellAppLink || !/^https?:\/\//i.test(sellAppLink)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'A valid secure checkout link is required.' }));
    }

    const SMTP_HOST = pickEnv('SMTP_HOST', null);
    const SMTP_PORT = Number(pickEnv('SMTP_PORT', '587'));
    const SMTP_USER = pickEnv('SMTP_USER', null);
    const SMTP_PASS = pickEnv('SMTP_PASS', null);
    const SMTP_SECURE = String(pickEnv('SMTP_SECURE', SMTP_PORT === 465 ? 'true' : 'false')).toLowerCase() === 'true';

    const FROM_EMAIL = pickEnv('FROM_EMAIL', SMTP_USER || 'support@gigaflixiptv.tv');
    const ADMIN_EMAIL = pickEnv('ADMIN_EMAIL', null);

    if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'SMTP is not configured on the server.' }));
    }
    if (!ADMIN_EMAIL) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Admin email is not configured on the server.' }));
    }

    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASS }
    });

    const buyerSubject = `Secure Checkout: Complete your order for ${tierName}`;
    const adminSubject = `NEW FORM FILLED: ${tierName} - ${fullName}`;

    const buyerHtml = buildBuyerHtml({ fullName, tierName, price, packageDetails, sellAppLink });
    const buyerText = buildBuyerText({ fullName, tierName, price, packageDetails, sellAppLink });

    const sendBuyer = transporter.sendMail({
      from: FROM_EMAIL,
      to: email,
      subject: buyerSubject,
      text: buyerText,
      html: buyerHtml
    });

    const sendAdmin = transporter.sendMail({
      from: FROM_EMAIL,
      to: ADMIN_EMAIL,
      subject: adminSubject,
      text: buildAdminText({ fullName, email, country, tierName })
    });

    await Promise.all([sendBuyer, sendAdmin]);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true }));
  } catch (err) {
    // Log SMTP or runtime errors for debugging
    console.error('send-orderlink error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'Failed to send email. Please try again later.' }));
  }
};

