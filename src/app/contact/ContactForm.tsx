"use client";

import { useState } from "react";
import { Turnstile } from "@/components/Turnstile";
import { useActionForm } from "@/components/useActionForm";

import { CONTACT_TOPICS, TRACK_TOPIC } from "@/lib/contact-topics";
import { sendContact } from "./actions";

export function ContactForm({ name, email, topic, message, botCheckKey }: { name: string; email: string; topic?: string; message?: string; botCheckKey: string | null }) {
  const [state, onSubmit, pending] = useActionForm(sendContact, undefined);
  const [chosen, setChosen] = useState(topic);
  const aboutTrack = chosen === TRACK_TOPIC;
  if (state?.ok)
    return (
      <div className="flex items-start gap-3" role="status">
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-lime" />
        <div>
          <p className="text-[15px] font-semibold text-bone">Thanks, we&apos;ve got it.</p>
          <p className="mt-0.5 text-[13px] text-mute">We&apos;ll reply to the email you gave.</p>
        </div>
      </div>
    );
  return (
    <form method="post" onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="label">Name</span>
          <input name="name" defaultValue={name} required className="input" autoComplete="name" />
        </label>
        <label className="block space-y-1.5">
          <span className="label">Email</span>
          <input name="email" type="email" defaultValue={email} required className="input" autoComplete="email" />
        </label>
      </div>
      <div className="space-y-1.5">
        <label className="block space-y-1.5">
          <span className="label">Topic</span>
          <select name="topic" className="input" defaultValue={topic} onChange={(e) => setChosen(e.target.value)}>
            {CONTACT_TOPICS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        {/* Read out with the Message field too (aria-describedby below). A receipt's address is private, and what's typed here is stored and emailed to support. */}
        {aboutTrack && (
          <p id="track-hint" className="text-[13px] leading-5 text-mute">
            Tell us the artist, the track&apos;s name and who you sent it to. Don&apos;t paste your receipt link: it&apos;s private.
          </p>
        )}
      </div>
      <label className="block space-y-1.5">
        <span className="label">Message</span>
        <textarea name="message" aria-describedby={aboutTrack ? "track-hint" : undefined} required maxLength={5000} className="input min-h-36 resize-y" defaultValue={message} />
      </label>
      {state?.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <Turnstile action="contact" siteKey={botCheckKey} />
      <button className="btn-lime min-h-11 w-full rounded-[13px] sm:w-auto" disabled={pending}>
        {pending ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
