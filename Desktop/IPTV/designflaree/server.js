import dotenv from 'dotenv';
import express from 'express';
import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Always load `.env` from the project folder (same folder as server.js), not the shell cwd
dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();

app.use(express.json({ limit: '100kb' }));

/** Quick check that SMTP env is present (no secrets returned). */
app.get('/api/health', (req, res) => {
  const hasMail =
    Boolean(process.env.ADMIN_EMAIL?.trim()) &&
    Boolean(process.env.SMTP_HOST?.trim()) &&
    Boolean(process.env.SMTP_USER?.trim()) &&
    Boolean(process.env.SMTP_PASS?.trim());
  res.json({ ok: true, mailConfigured: hasMail });
});

function requiredEnv(name) {
  const raw = process.env[name];
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

app.post('/api/notify-admin', async (req, res) => {
  try {
    const { fullName, email, country, tierName, price, pageUrl } = req.body ?? {};

    if (typeof fullName !== 'string' || fullName.trim().length < 2) {
      return res.status(400).json({ ok: false, error: 'Full name is required.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ ok: false, error: 'A valid business email is required.' });
    }
    if (typeof country !== 'string' || country.trim().length < 2) {
      return res.status(400).json({ ok: false, error: 'Country is required.' });
    }

    const safeTierName =
      typeof tierName === 'string' && tierName.trim() ? tierName.trim() : 'DesignFlare Service Request';
    const safePrice = typeof price === 'string' ? price.trim() : '';

    let adminEmail;
    let smtpHost;
    let smtpPort;
    let smtpUser;
    let smtpPass;
    let smtpSecure;

    try {
      adminEmail = requiredEnv('ADMIN_EMAIL');
      smtpHost = requiredEnv('SMTP_HOST');
      smtpPort = Number(requiredEnv('SMTP_PORT'));
      smtpUser = requiredEnv('SMTP_USER');
      smtpPass = requiredEnv('SMTP_PASS');
      smtpSecure = String(process.env.SMTP_SECURE ?? '').toLowerCase() === 'true';
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: 'Email service is not configured on this server yet.'
      });
    }

    const orderFrom = process.env.ORDER_FROM || 'order@support-tv.com';
    const fromName = process.env.FROM_NAME || 'DesignFlare Orders';

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(smtpPort) ? smtpPort : 587,
      secure: smtpSecure,
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });

    const subject = `NEW SALES LEAD: DesignFlare Service Request - ${safeTierName}`;

    const lines = [
      'You have a new design inquiry.',
      '',
      `Client Name: ${fullName.trim()}`,
      `Client Email: ${email.trim()}`,
      `Location: ${country.trim()}`,
      `Requested Tier: ${safeTierName}${safePrice ? ` (${safePrice})` : ''}`,
      '',
      'Next Action: Log into Payoneer and send a Payment Request to this email.'
    ];

    if (typeof pageUrl === 'string' && pageUrl.trim()) {
      lines.push('', `Page: ${pageUrl.trim()}`);
    }

    const text = lines.join('\n');

    const html = `
      <div style="font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; color: #0f172a; line-height: 1.5;">
        <div style="max-width: 680px; margin: 0 auto; padding: 24px;">
          <div style="border: 1px solid rgba(148,163,184,.35); border-radius: 16px; overflow: hidden;">
            <div style="padding: 18px 20px; background: linear-gradient(135deg,#4f46e5,#6366f1); color: white;">
              <div style="font-weight: 800; letter-spacing: .02em;">DesignFlare</div>
              <div style="opacity: .9; font-size: 13px;">Internal lead notification</div>
            </div>
            <div style="padding: 20px; background: #ffffff;">
              <p style="margin: 0 0 14px 0; font-weight: 700;">You have a new design inquiry.</p>
              <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                <tr><td style="padding: 8px 0; color: #475569; width: 160px;">Client Name</td><td style="padding: 8px 0; font-weight: 600;">${escapeHtml(
                  fullName.trim()
                )}</td></tr>
                <tr><td style="padding: 8px 0; color: #475569;">Client Email</td><td style="padding: 8px 0; font-weight: 600;">${escapeHtml(
                  email.trim()
                )}</td></tr>
                <tr><td style="padding: 8px 0; color: #475569;">Location</td><td style="padding: 8px 0; font-weight: 600;">${escapeHtml(
                  country.trim()
                )}</td></tr>
                <tr><td style="padding: 8px 0; color: #475569;">Requested Tier</td><td style="padding: 8px 0; font-weight: 600;">${escapeHtml(
                  safeTierName
                )}${safePrice ? ` <span style="color:#64748b; font-weight: 500;">(${escapeHtml(safePrice)})</span>` : ''}</td></tr>
              </table>
              <div style="margin-top: 16px; padding: 14px 16px; background: rgba(99,102,241,.08); border: 1px solid rgba(99,102,241,.18); border-radius: 14px;">
                <div style="font-weight: 800; margin-bottom: 4px;">Next Action</div>
                <div style="color: #334155;">Log into Payoneer and send a Payment Request to this email.</div>
              </div>
              ${
                typeof pageUrl === 'string' && pageUrl.trim()
                  ? `<p style="margin: 16px 0 0 0; font-size: 12px; color: #64748b;">Page: ${escapeHtml(
                      pageUrl.trim()
                    )}</p>`
                  : ''
              }
            </div>
          </div>
          <p style="margin: 12px 0 0 0; font-size: 12px; color: #94a3b8;">This email is intended for internal management only.</p>
        </div>
      </div>
    `.trim();

    try {
      await transporter.sendMail({
        from: `"${fromName}" <${orderFrom}>`,
        to: adminEmail,
        subject,
        text,
        html,
        replyTo: email.trim()
      });
    } catch (err) {
      console.error('[notify-admin] SMTP send failed:', err?.message || err);
      return res.status(502).json({
        ok: false,
        error:
          'Unable to send email (check Gmail App Password and that the site is opened via http://localhost:3000, not as a file). See terminal for details.'
      });
    }

    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Server error. Please try again.' });
  }
});

// Static files last so /api/* is never shadowed by the filesystem
app.use(express.static(__dirname));

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`DesignFlare server running on http://localhost:${port}`);
});

