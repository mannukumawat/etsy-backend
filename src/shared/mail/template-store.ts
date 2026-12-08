import { prisma } from '../database/prisma.js';
import { badRequest, notFound } from '../errors/http-error.js';
import { brandedEmail, escapeHtml } from './email-template.js';

export const EMAIL_TEMPLATE_DEFINITIONS = {
  registration_otp: {
    label: 'Registration OTP',
    description: 'Sent when a new customer verifies their email before account creation.',
    placeholders: ['code', 'expiresMinutes'],
  },
  password_reset_otp: {
    label: 'Password reset OTP',
    description: 'Sent when an existing customer requests a password reset.',
    placeholders: ['name', 'code', 'expiresMinutes'],
  },
  contact_reply: {
    label: 'Customer message reply',
    description: 'Sent when an admin replies to a storefront contact message.',
    placeholders: ['name', 'reply', 'subject', 'reference', 'originalMessage'],
  },
  restock_alert: {
    label: 'Back in stock alert',
    description: 'Sent to shoppers who asked to be notified when a sold-out product is available again.',
    placeholders: ['productName', 'productUrl'],
  },
  offer_decision: {
    label: 'Offer decision',
    description: 'Sent when the store owner accepts, declines or counters a buyer offer.',
    placeholders: ['name', 'productName', 'offerAmount', 'message', 'details', 'offersUrl'],
  },
} as const;

export type EmailTemplateKey = keyof typeof EMAIL_TEMPLATE_DEFINITIONS;
type EmailTemplateRow = { key: EmailTemplateKey; label: string; subject: string; body: string; updatedAt: Date };

export async function listEmailTemplates() {
  const rows = await prisma.$queryRawUnsafe<EmailTemplateRow[]>(`SELECT \`key\`, label, subject, body, updatedAt FROM email_templates ORDER BY label`);
  return rows.map((row) => ({ ...row, ...EMAIL_TEMPLATE_DEFINITIONS[row.key] }));
}

export async function saveEmailTemplate(key: string, subject: string, body: string) {
  if (!(key in EMAIL_TEMPLATE_DEFINITIONS)) throw notFound('Email template not found.');
  const definition = EMAIL_TEMPLATE_DEFINITIONS[key as EmailTemplateKey];
  const used = [...subject.matchAll(/{{\s*([A-Za-z]+)\s*}}/g), ...body.matchAll(/{{\s*([A-Za-z]+)\s*}}/g)].map((m) => m[1]);
  const unknown = used.find((name) => !definition.placeholders.includes(name as never));
  if (unknown) throw badRequest(`Unknown placeholder: {{${unknown}}}.`);
  await prisma.$executeRawUnsafe(
    `INSERT INTO email_templates (\`key\`, label, subject, body, updatedAt) VALUES (?, ?, ?, ?, NOW(3))
     ON DUPLICATE KEY UPDATE subject = VALUES(subject), body = VALUES(body), updatedAt = NOW(3)`,
    key, definition.label, subject.trim(), body.trim(),
  );
  const [row] = await prisma.$queryRawUnsafe<EmailTemplateRow[]>(`SELECT \`key\`, label, subject, body, updatedAt FROM email_templates WHERE \`key\` = ?`, key);
  return { ...row, ...definition };
}

function interpolate(input: string, values: Record<string, string>) {
  return input.replace(/{{\s*([A-Za-z]+)\s*}}/g, (_match, name: string) => values[name] ?? '');
}

export async function renderEmailTemplate(key: EmailTemplateKey, values: Record<string, string>) {
  const [row] = await prisma.$queryRawUnsafe<EmailTemplateRow[]>(`SELECT \`key\`, label, subject, body, updatedAt FROM email_templates WHERE \`key\` = ?`, key);
  if (!row) throw new Error(`Required email template '${key}' is missing. Run database migrations.`);
  const subject = interpolate(row.subject, values);
  const text = interpolate(row.body, values);
  let content = escapeHtml(text).replace(/\r?\n/g, '<br>');
  if (values.code) {
    content = content.replace(
      escapeHtml(values.code),
      `<span style="display:block;margin:18px 0;padding:18px;text-align:center;background:#fdf4ee;border:1px solid #f5c6a8;border-radius:10px;font-size:34px;font-weight:700;letter-spacing:10px;color:#9f3c14">${escapeHtml(values.code)}</span>`,
    );
  }
  return { subject, text, html: brandedEmail(subject, `<div style="color:#4a433d;line-height:1.7">${content}</div>`) };
}
