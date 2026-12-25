"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/Toast";
import { pauseLink, resumeLink } from "./actions/desk";
import { linkUnchanged, type TeamDesk } from "./linkWords";

/**
 * Pausing the desk's link and opening it again, for the switch in Settings and the one on the Floor. It flips at once
 * and undoes itself, with a message, if the server says no. `message` is the note senders see while it is paused.
 */
export function useLinkPause(server: boolean, message: string, desk: TeamDesk) {
  const [paused, setPaused] = useState(server);
  const [busy, start] = useTransition();
  const toast = useToast();
  // Follow the server once it confirms (or if it changes elsewhere).
  const [seen, setSeen] = useState(server);
  if (seen !== server) {
    setSeen(server);
    setPaused(server);
  }
  const flip = () => {
    const next = !paused;
    setPaused(next);
    start(async () => {
      try {
        if (next) {
          const fd = new FormData();
          fd.set("message", message);
          await pauseLink(fd);
          toast.show({ message: "Link paused" });
        } else {
          await resumeLink();
          toast.show({ message: "Link open again" });
        }
      } catch {
        setPaused(!next);
        toast.show({ message: linkUnchanged(desk), tone: "error" });
      }
    });
  };
  return { paused, busy, flip };
}
