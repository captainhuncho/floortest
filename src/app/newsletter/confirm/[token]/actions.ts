"use server";

import { asText } from "@/lib/clean-text";
import { confirmSubscription } from "@/lib/newsletter";

/** The newsletter's confirm button (a POST): only pressing it confirms the sign-up. */
export async function confirmNewsletter(token: string) {
  return confirmSubscription(asText(token).slice(0, 64));
}
