"use server";

import { q } from "@/lib/db";

import { currentPerson } from "@/lib/auth";
import { noLinks, sendMail } from "@/lib/mail";
import { cleanLines, cleanText } from "@/lib/clean-text";
import { quoted } from "@/lib/email-html";
import { newEmail } from "@/lib/email-normal";
import { CONTACT_TOPICS } from "@/lib/contact-topics";
import { allow, requestIp } from "@/lib/ratelimit";
import { BOT_MESSAGE, passedTurnstile } from "@/lib/turnstile";
import { supportEmail } from "@/lib/site";

export type ContactState = { ok?: boolean; error?: string } | undefined;

export async function sendContact(_: ContactState, form: FormData): Promise<ContactState> {
  if (!(await allow("contact_ip", await requestIp(), 5, 3_600_000))) return { error: "Too many messages from this connection. Try again in an hour." };
  if (!(await passedTurnstile(form.get("cf-turnstile-response"), await requestIp(), "contact"))) return { error: BOT_MESSAGE };

  const name = cleanText(form.get("name"), 100);
  const email = newEmail(form.get("email"));
  const rawTopic = form.get("topic");
  const topic = CONTACT_TOPICS.find((t) => t === rawTopic) ?? "General";
  const message = cleanLines(form.get("message"), 5000);
  if (!name || !message) return { error: "Add your name and a message." };
  if (!email || email.includes("/")) return { error: "Enter a valid email so we can reply." };

  const user = await currentPerson();
  // Kept in the admin inbox whether or not SUPPORT_EMAIL is set.
  await q.run(
    "INSERT INTO contact_messages (user_id, name, email, topic, message, created_at) VALUES (?,?,?,?,?,?)",
    user?.id ?? null,
    name,
    email,
    topic,
    message,
    Date.now(),
  );
  await sendMail({
    userId: user?.id ?? null,
    audience: "support",
    to: supportEmail() ?? "support (SUPPORT_EMAIL not set)",
    subject: `[${topic}] ${noLinks(name, 100)}`,
    // The visitor's words as one quoted block.
    body: `From: ${noLinks(name, 100)} <${email}>${user ? `\nAccount: @${user.handle}` : ""}\n\n${quoted(noLinks(message, 5000))}`,
  });
  return { ok: true };
}
