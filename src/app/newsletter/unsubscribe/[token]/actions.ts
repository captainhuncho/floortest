"use server";

import { asText } from "@/lib/clean-text";
import { unsubscribeNewsletter } from "@/lib/newsletter";

/** The newsletter's unsubscribe button (a POST): only pressing it unsubscribes. */
export async function leaveNewsletter(token: string) {
  return unsubscribeNewsletter(asText(token).slice(0, 64));
}
