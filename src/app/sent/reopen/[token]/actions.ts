"use server";

import { asText } from "@/lib/clean-text";
import { confirmReopenAlert } from "@/lib/reopen";

/** The reopen alert's confirm button (a POST): only pressing it arms the alert. */
export async function confirmReopen(token: string) {
  return confirmReopenAlert(asText(token).slice(0, 64));
}
