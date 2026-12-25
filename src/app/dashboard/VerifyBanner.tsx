"use client";

import { useState, useTransition } from "react";
import { resendEmailVerification } from "../(auth)/actions";
import { DeskNote } from "./DeskLook";

/** Sends the confirmation email again; used by the banner and the Floor's checklist step. */
export function ResendVerification({ className = "", label = "Resend email" }: { className?: string; label?: string }) {
  const [sent, setSent] = useState<null | boolean>(null);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={`tap min-h-6 w-fit font-medium text-lime underline-offset-4 hover:underline disabled:opacity-50 ${className}`}
      disabled={pending || sent === true}
      onClick={() => start(async () => setSent(await resendEmailVerification()))}
    >
      {sent === true ? "Sent. Check your email." : sent === false ? "Not sent. Try again in a minute" : label}
    </button>
  );
}

/**
 * Until the receiver confirms their email, resets and alerts may not reach them. Shown on Send; the Floor has
 * the same line in the new look (VerifyLine). Not on every screen.
 */
export function VerifyBanner({ email }: { email: string }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-lime/30 bg-lime/[0.07] px-4 py-2.5 text-sm sm:px-6">
      <span className="min-w-0">
        Confirm <span className="font-medium">{email}</span> so alerts and password resets reach you.
      </span>
      <ResendVerification />
    </div>
  );
}

/** The same line on the Floor, in the new look. */
export function VerifyLine({ email }: { email: string }) {
  return (
    <div role="status" className="mb-4">
      <DeskNote icon="mail">
        <div className="flex flex-wrap items-center gap-x-4">
          <span className="min-w-0 flex-1 basis-60 break-words">Confirm {email} so alerts and password resets reach you.</span>
          <ResendVerification label="Send it again" className="min-h-11! font-semibold! text-bone! underline" />
        </div>
      </DeskNote>
    </div>
  );
}
