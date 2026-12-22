import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { Problem } from "./model.ts";

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function invitationMessage(workspace: string, role: string, link: string) {
  const subject = "Your Neander Split Testing workspace invitation";
  const explanation = `You’ve been invited to join ${workspace} as ${role} in Neander Split Testing.`;
  const expiry = "This invitation expires in 48 hours. Use the verified email that received this message.";
  const footer = "If you weren’t expecting this invitation, you can ignore this email.";
  return {
    subject,
    text: `${explanation}\n\nOpen workspace invitation: ${link}\n\n${expiry}\n\n${footer}`,
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#f4f5f4;color:#172320;font:16px/1.55 system-ui,sans-serif">
      <div style="max-width:552px;margin:0 auto;padding:24px"><div style="background:#ffffff;border:1px solid #dce4df;border-radius:12px;padding:24px;overflow-wrap:anywhere">
        <p style="font-weight:700;color:#166056">Neander Split Testing</p><h1 style="font-size:26px;line-height:1.2">You’re invited</h1>
        <p>${escape(explanation)}</p><p><a href="${escape(link)}" style="display:inline-block;padding:10px 16px;background:#166056;color:#ffffff;border-radius:6px">Open workspace invitation</a></p>
        <p>${escape(expiry)}</p><p>${escape(footer)}</p></div></div></body></html>`,
  };
}

export async function deliverInvitation(recipient: string, message: ReturnType<typeof invitationMessage>) {
  const sender = process.env.NEANDER_EMAIL_FROM;
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
  const configurationSet = process.env.AWS_SES_CONFIGURATION_SET;
  if (!sender || !region || !configurationSet) throw new Problem(503, "Managed invitation delivery is unavailable.");
  const client = new SESv2Client({ region, maxAttempts: 1 });
  try {
    const result = await client.send(new SendEmailCommand({
      FromEmailAddress: sender, ConfigurationSetName: configurationSet, Destination: { ToAddresses: [recipient] },
      Content: { Simple: {
        Subject: { Charset: "UTF-8", Data: message.subject },
        Body: { Html: { Charset: "UTF-8", Data: message.html }, Text: { Charset: "UTF-8", Data: message.text } },
      } },
    }), { abortSignal: AbortSignal.timeout(8000) });
    if (!result.MessageId) throw new Error("Missing SES acknowledgement");
  } catch {
    throw new Problem(502, "The invitation could not be confirmed. Reissue it to send a fresh link.");
  } finally {
    client.destroy();
  }
}
