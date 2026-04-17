// Email sender backed by the Replit Resend integration.
// Connection is established via Replit's connector — no API key in code.
// We re-fetch credentials on each call (tokens may rotate); cheap in practice
// because emails are rare (signup / approve / reject only).

import { Resend } from "resend";

interface ResendCreds {
  apiKey: string;
  fromEmail: string;
}

async function getCredentials(): Promise<ResendCreds> {
  const hostname = process.env.REPLIT_CONNECTORS_HOSTNAME;
  const xReplitToken = process.env.REPL_IDENTITY
    ? "repl " + process.env.REPL_IDENTITY
    : process.env.WEB_REPL_RENEWAL
    ? "depl " + process.env.WEB_REPL_RENEWAL
    : null;

  if (!hostname || !xReplitToken) {
    throw new Error("Resend connector unavailable (missing Replit env)");
  }

  const res = await fetch(
    `https://${hostname}/api/v2/connection?include_secrets=true&connector_names=resend`,
    { headers: { Accept: "application/json", "X-Replit-Token": xReplitToken } },
  );
  const data = (await res.json()) as { items?: Array<{ settings?: { api_key?: string; from_email?: string } }> };
  const item = data?.items?.[0];
  if (!item?.settings?.api_key || !item.settings.from_email) {
    throw new Error("Resend not connected");
  }
  return { apiKey: item.settings.api_key, fromEmail: item.settings.from_email };
}

export interface SendEmailArgs {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export async function sendEmail(args: SendEmailArgs): Promise<void> {
  let creds: ResendCreds;
  try {
    creds = await getCredentials();
  } catch (err) {
    console.error("[email] Resend credentials unavailable, skipping send:", err);
    return;
  }
  const fromName = process.env.EMAIL_FROM_NAME || "Pit AI";
  const from = `${fromName} <${creds.fromEmail}>`;
  const resend = new Resend(creds.apiKey);
  try {
    const { error } = await resend.emails.send({
      from,
      to: args.to,
      subject: args.subject,
      html: args.html,
      text: args.text,
    });
    if (error) {
      console.error("[email] Resend returned error:", error);
    }
  } catch (err) {
    console.error("[email] sendEmail failed:", err);
  }
}

// ── Templates ──────────────────────────────────────────────────────────────
const SITE_URL =
  process.env.PIT_AI_SITE_URL ||
  (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://pit-ai.replit.app");

function wrap(bodyHtml: string): string {
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#222;max-width:560px;margin:0 auto;padding:24px;line-height:1.5">
${bodyHtml}
<hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
<p style="font-size:12px;color:#888">Pit AI — your remote PC assistant.</p>
</body></html>`;
}

export function signupReceivedEmail(): { subject: string; html: string; text: string } {
  const subject = "We received your Pit AI signup";
  const text =
    `Thanks for signing up for Pit AI!\n\n` +
    `Your account is awaiting review by the owner. We'll send you another email as soon as it's approved (or if it's declined).\n\n` +
    `You don't need to do anything in the meantime.\n\n` +
    `— Pit AI`;
  const html = wrap(
    `<h2 style="margin-top:0">Thanks for signing up</h2>
<p>Your Pit AI account is <b>awaiting review</b> by the owner.</p>
<p>We'll let you know as soon as your account has been reviewed — no need to keep checking the login page.</p>`,
  );
  return { subject, html, text };
}

export function accountApprovedEmail(): { subject: string; html: string; text: string } {
  const subject = "Your Pit AI account is now active";
  const text =
    `Good news — your Pit AI account has been approved.\n\n` +
    `You can now sign in: ${SITE_URL}\n\n` +
    `— Pit AI`;
  const html = wrap(
    `<h2 style="margin-top:0">Your account is active 🎉</h2>
<p>Your Pit AI account has been approved by the owner. You can sign in any time:</p>
<p><a href="${SITE_URL}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px">Sign in to Pit AI</a></p>
<p style="font-size:13px;color:#666">Or open: <a href="${SITE_URL}">${SITE_URL}</a></p>`,
  );
  return { subject, html, text };
}

export function accountRejectedEmail(): { subject: string; html: string; text: string } {
  const subject = "Your Pit AI signup request";
  const text =
    `Hi,\n\n` +
    `Thanks for your interest in Pit AI. After review, we're not able to approve your account at this time.\n\n` +
    `If you believe this was a mistake, please reach out to the site owner directly.\n\n` +
    `— Pit AI`;
  const html = wrap(
    `<h2 style="margin-top:0">About your Pit AI signup</h2>
<p>Thanks for your interest in Pit AI.</p>
<p>After review, we're <b>unable to approve your account</b> at this time.</p>
<p>If you believe this was a mistake, please contact the site owner directly.</p>`,
  );
  return { subject, html, text };
}
