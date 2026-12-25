import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { allowedRecipient } from "./config";

export type Message = {
  to: string; subject: string; heading: string; text: string; action: string; url: string; footer: string;
};

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, letter => entities[letter]);

export function renderMail(message: Message) {
  const { subject, heading, text, action, url, footer } = message;
  return {
    text: ["Neander Month-End Close", heading, text, action + ": " + url, footer].join("\n\n"),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(subject)}</title><style>a:focus-visible{outline:3px solid #3c2973;outline-offset:4px}</style></head>
<body style="margin:0;background:#f5f4f8;color:#242132;font:16px/1.55 system-ui,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden" aria-hidden="true">${escape(text)}</div>
<main style="box-sizing:border-box;max-width:600px;margin:auto;padding:20px 14px;overflow-wrap:anywhere">
<div style="box-sizing:border-box;background:#fff;border:1px solid #dedbe5;border-radius:12px;padding:24px">
<p style="margin:0 0 20px;font-weight:700">Neander Month-End Close</p>
<h1 style="margin:0 0 12px;font-size:25px;line-height:1.25">${escape(heading)}</h1>
<p style="margin:0 0 22px">${escape(text)}</p>
<p style="margin:0 0 22px"><a style="box-sizing:border-box;display:inline-block;padding:11px 18px;min-height:44px;background:#40316e;border-radius:7px;color:white;font-weight:700;text-decoration:none" href="${escape(url)}">${escape(action)}</a></p>
<p style="border-top:1px solid #dedbe5;padding-top:14px;margin:0;font-size:14px;color:#494357">${escape(footer)}</p>
</div></main></body></html>`,
  };
}

let ses: SESv2Client | undefined;
export async function sendMail(message: Message) {
  const from = process.env.NEANDER_EMAIL_FROM;
  const configuration = process.env.AWS_SES_CONFIGURATION_SET;
  if (!from || !configuration || !allowedRecipient(message.to)) throw new Error("Managed email is unavailable for this recipient");
  const { text, html } = renderMail(message);
  ses ??= new SESv2Client({ maxAttempts: 1 });
  const result = await ses.send(new SendEmailCommand({
    FromEmailAddress: from, ConfigurationSetName: configuration, Destination: { ToAddresses: [message.to] },
    Content: { Simple: {
      Subject: { Data: message.subject, Charset: "UTF-8" },
      Body: { Text: { Data: text, Charset: "UTF-8" }, Html: { Data: html, Charset: "UTF-8" } },
    } },
  }), { abortSignal: AbortSignal.timeout(6500) });
  if (!result.MessageId) throw new Error("Managed email did not acknowledge delivery submission");
}
