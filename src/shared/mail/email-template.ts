export const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

export function brandedEmail(title: string, content: string, preheader = title) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f7f3ed;font-family:Arial,sans-serif;color:#2b2724">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f3ed;padding:32px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #e7ddcf;border-radius:14px;overflow:hidden">
    <tr><td style="background:#2b2724;padding:22px 28px;color:#fff;font-family:Georgia,serif;font-size:24px">Dignity Art Edge</td></tr>
    <tr><td style="padding:32px 28px"><h1 style="margin:0 0 20px;font-family:Georgia,serif;font-size:28px;font-weight:600">${escapeHtml(title)}</h1>${content}</td></tr>
    <tr><td style="border-top:1px solid #e7ddcf;padding:20px 28px;color:#6b625a;font-size:12px;line-height:1.6">Dignity Art Edge Pvt. Ltd.<br>This is an automated transactional email. Please do not share verification codes.</td></tr>
  </table>
</td></tr></table></body></html>`;
}

export function otpEmailHtml(title: string, code: string) {
  return brandedEmail(title, `<p style="margin:0 0 18px;color:#4a433d;line-height:1.6">Use this verification code to continue:</p>
    <div style="margin:0 0 20px;padding:18px;text-align:center;background:#fdf4ee;border:1px solid #f5c6a8;border-radius:10px;font-size:34px;font-weight:700;letter-spacing:10px;color:#9f3c14">${escapeHtml(code)}</div>
    <p style="margin:0;color:#6b625a;font-size:14px;line-height:1.6">This code expires in 10 minutes. If you did not request it, you can safely ignore this email.</p>`);
}
