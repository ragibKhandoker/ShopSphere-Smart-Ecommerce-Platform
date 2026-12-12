import nodemailer from 'nodemailer';

// Outgoing email over SMTP (Gmail, Brevo, Mailgun, SES, Zoho…). Configured only through
// environment variables: EMAIL_HOST, EMAIL_PORT, EMAIL_SECURE, EMAIL_USER, EMAIL_PASS, EMAIL_FROM.

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Set by the email queue, so a repeated try is recognisable as the same email. */
  messageId?: string;
}

type Transporter = ReturnType<typeof nodemailer.createTransport>;
let transporter: Transporter | undefined;

export const isMailConfigured = () =>
  Boolean(process.env.EMAIL_HOST && process.env.EMAIL_USER && process.env.EMAIL_PASS);

const getTransporter = () => {
  if (!isMailConfigured()) {
    throw new Error('Email is not configured: set EMAIL_HOST, EMAIL_USER and EMAIL_PASS in backend/.env');
  }
  if (!transporter) {
    const port = Number(process.env.EMAIL_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port,
      // 465 = TLS from the start; 587 / 25 = STARTTLS upgrade (required below).
      secure: process.env.EMAIL_SECURE ? process.env.EMAIL_SECURE === 'true' : port === 465,
      requireTLS: port !== 465 && process.env.EMAIL_REQUIRE_TLS !== 'false',
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
      // Fail fast instead of holding the sign-up request open for minutes.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return transporter;
};

/** Sends one email. Returning means the SMTP server accepted it; anything else throws. */
export const sendMail = async ({ to, subject, html, text, messageId }: MailMessage) => {
  const from = process.env.EMAIL_FROM || `ShopSphere <${process.env.EMAIL_USER}>`;
  const info = await getTransporter().sendMail({ from, to, subject, html, text, ...(messageId && { messageId }) });
  if (!info.accepted?.length) throw new Error('The mail server did not accept the recipient');
};

/** Startup check: logs whether the SMTP server accepts our login. Never throws. */
export const verifyMailer = async () => {
  if (!isMailConfigured()) {
    console.warn(' ⚠️  Email is not configured (EMAIL_HOST / EMAIL_USER / EMAIL_PASS): codes, welcome and order emails can’t be sent.');
    return false;
  }
  try {
    await getTransporter().verify();
    console.log(` ➜  Email:       ✅ SMTP ready (${process.env.EMAIL_HOST})`);
    return true;
  } catch (err) {
    console.warn(` ⚠️  Email: SMTP login failed (${(err as Error).message}). Codes, welcome and order emails can’t be sent.`);
    return false;
  }
};
