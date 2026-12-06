const nodemailer = require('nodemailer');

const getSmtpCredentials = () => {
  const user = (process.env.SMTP_USER || process.env.GMAIL_USER || '').trim();
  const rawPass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '';
  // Remove spaces in case a 16-character Google App Password was copied with spaces
  const pass = rawPass.replace(/\s+/g, '').trim();
  return { user, pass };
};

const isMailerConfigured = () => {
  const { user, pass } = getSmtpCredentials();
  return Boolean(user && user.includes('@') && pass);
};

const createTransporter = () => {
  const { user, pass } = getSmtpCredentials();
  if (!user || !pass) {
    throw new Error('Gmail SMTP credentials (SMTP_USER and SMTP_PASS) are not configured.');
  }
  if (!user.includes('@')) {
    throw new Error('SMTP_USER must be your full Gmail address (e.g. yourname@gmail.com), not the app password label.');
  }

  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
};

/**
 * Sends a 6-digit password reset OTP to the admin's Gmail address.
 */
const sendPasswordResetOtp = async ({ to, otp, adminName = 'Administrator', schoolName = 'School Admin Portal' }) => {
  const { user } = getSmtpCredentials();
  const transporter = createTransporter();
  const fromAddress = (process.env.SMTP_FROM || `"${schoolName}" <${user}>`).trim();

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

  await transporter.sendMail({
    from: fromAddress,
    to,
    subject,
    text,
    html
  });
};

module.exports = {
  isMailerConfigured,
  sendPasswordResetOtp
};
