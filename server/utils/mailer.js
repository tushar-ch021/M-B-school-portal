const nodemailer = require('nodemailer');

const getSmtpCredentials = () => {
  const user = (process.env.SMTP_USER || process.env.GMAIL_USER || '').trim();
  const rawPass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '';
  // Remove spaces in case a 16-character Google App Password was copied with spaces
  const pass = rawPass.replace(/\s+/g, '').trim();
  return { user, pass };
};

const getEmailProvider = () => {
  if (process.env.EMAIL_WEBHOOK_URL && process.env.EMAIL_WEBHOOK_URL.trim()) {
    return 'webhook';
  }
  if (process.env.BREVO_API_KEY && process.env.BREVO_API_KEY.trim()) {
    return 'brevo';
  }
  if (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim()) {
    return 'resend';
  }
  const { user, pass } = getSmtpCredentials();
  if (user && user.includes('@') && pass) {
    return 'smtp';
  }
  return null;
};

const isMailerConfigured = () => Boolean(getEmailProvider());

const sendViaWebhook = async ({ to, subject, text, html }) => {
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL.trim();
  const secret = (process.env.EMAIL_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    console.warn('SECURITY WARNING: EMAIL_WEBHOOK_URL is configured without EMAIL_WEBHOOK_SECRET.');
  }

  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to,
      subject,
      text,
      html,
      secret
    }),
    signal: AbortSignal.timeout(15000)
  });

  const bodyText = await response.text();
  if (!response.ok) {
    console.error(`Email webhook HTTP ${response.status}:`, bodyText.slice(0, 200));
    throw new Error(`Email webhook request failed (${response.status}).`);
  }

  let parsed;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    throw new Error('Email webhook returned a non-JSON response.');
  }

  if (parsed && parsed.ok === false) {
    console.error('Email webhook rejected payload:', parsed.error);
    throw new Error('Email webhook rejected the request.');
  }
};

const sendViaBrevo = async ({ to, subject, text, html, schoolName }) => {
  const apiKey = process.env.BREVO_API_KEY.trim();
  const senderEmail = (process.env.BREVO_SENDER_EMAIL || process.env.SMTP_USER || '').trim();
  if (!senderEmail || !senderEmail.includes('@')) {
    throw new Error('BREVO_SENDER_EMAIL (or SMTP_USER) must be set to a verified Gmail/sender address.');
  }

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': apiKey
    },
    body: JSON.stringify({
      sender: { name: schoolName, email: senderEmail },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text
    }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error(`Brevo API error (${response.status}):`, errText.slice(0, 200));
    throw new Error(`Brevo email delivery failed (${response.status}).`);
  }
};

const sendViaResend = async ({ to, subject, text, html, schoolName }) => {
  const apiKey = process.env.RESEND_API_KEY.trim();
  const from = (process.env.RESEND_FROM || `${schoolName} <onboarding@resend.dev>`).trim();

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
      text
    }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error(`Resend API error (${response.status}):`, errText.slice(0, 200));
    throw new Error(`Resend email delivery failed (${response.status}).`);
  }
};

const sendViaSmtp = async ({ to, subject, text, html, schoolName }) => {
  const { user, pass } = getSmtpCredentials();
  if (!user || !pass) {
    throw new Error('Gmail SMTP credentials (SMTP_USER and SMTP_PASS) are not configured.');
  }
  if (!user.includes('@')) {
    throw new Error('SMTP_USER must be your full Gmail address (e.g. yourname@gmail.com), not the app password label.');
  }

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  const fromAddress = (process.env.SMTP_FROM || `"${schoolName}" <${user}>`).trim();
  await transporter.sendMail({
    from: fromAddress,
    to,
    subject,
    text,
    html
  });
};

/**
 * Sends a 6-digit password reset OTP to the admin's Gmail address.
 * Supports HTTPS providers (Webhook / Brevo / Resend) for Render Free Tier and Gmail SMTP fallback.
 */
const sendPasswordResetOtp = async ({ to, otp, adminName = 'Administrator', schoolName = 'School Admin Portal' }) => {
  const provider = getEmailProvider();
  if (!provider) {
    throw new Error('No email provider configured on the server.');
  }

  const subject = `${schoolName} - Password Reset OTP`;
  const text = [
    `Hello ${adminName},`,
    '',
    `Your one-time password (OTP) to reset your ${schoolName} admin password is: ${otp}`,
    '',
    'This OTP is valid for 10 minutes. Do not share it with anyone.',
    'If you did not request a password reset, you can safely ignore this email.'
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
      <div style="background-color: #1b3a6b; color: #ffffff; padding: 20px 24px;">
        <h2 style="margin: 0; font-size: 18px;">${schoolName}</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.85;">Admin Password Reset Verification</p>
      </div>
      <div style="padding: 24px; color: #1f2937; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">Hello <strong>${adminName}</strong>,</p>
        <p>Use the 6-digit verification code below to reset your administrator password:</p>
        <div style="margin: 24px 0; padding: 16px; background-color: #f3f6fb; border: 1px dashed #1b3a6b; border-radius: 8px; text-align: center;">
          <span style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #1b3a6b;">${otp}</span>
        </div>
        <p style="font-size: 12px; color: #4b5563;">
          This code expires in <strong>10 minutes</strong>. Never share this OTP with anyone.
        </p>
        <p style="font-size: 12px; color: #6b7280; margin-bottom: 0;">
          If you did not request this password reset, please ignore this email—your current password remains unchanged.
        </p>
      </div>
    </div>
  `;

  if (provider === 'webhook') {
    await sendViaWebhook({ to, subject, text, html });
  } else if (provider === 'brevo') {
    await sendViaBrevo({ to, subject, text, html, schoolName });
  } else if (provider === 'resend') {
    await sendViaResend({ to, subject, text, html, schoolName });
  } else {
    await sendViaSmtp({ to, subject, text, html, schoolName });
  }
};

module.exports = {
  getEmailProvider,
  isMailerConfigured,
  sendPasswordResetOtp
};
