import type { Env } from "../types";

export const emailConfigured = (env: Env) => !!(env.RESEND_API_KEY && env.EMAIL_FROM);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Sends through Resend when RESEND_API_KEY + EMAIL_FROM are set; otherwise does nothing. Never throws. */
const toBase64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
export async function sendEmail(env: Env, to: string, subject: string, lines: string[], link?: string, attachments?: { filename: string; bytes: Uint8Array }[]): Promise<boolean> {
  if (!emailConfigured(env)) return false;
  const url = link && env.APP_URL ? `${env.APP_URL.replace(/\/$/, "")}${link}` : null;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#1c1830"><h2 style="margin:0 0 12px">${esc(subject)}</h2>${lines.map((l) => `<p style="margin:4px 0">${esc(l)}</p>`).join("")}${url ? `<p style="margin-top:16px"><a href="${esc(url)}" style="background:#7229e0;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none">Open in CRM</a></p>` : ""}</div>`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html, ...(attachments?.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: toBase64(a.bytes) })) } : {}) }),
    });
    if (!res.ok) console.error("Email send failed", res.status, await res.text());
    return res.ok;
  } catch (e) {
    console.error("Email send error", e);
    return false;
  }
}
