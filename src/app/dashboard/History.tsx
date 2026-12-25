import type { EventRow } from "@/lib/db";
import { fmtDate } from "@/lib/format";

const LABEL: Record<EventRow["type"], string> = {
  submitted: "Sent",
  played: "You listened to",
  downloaded: "You downloaded",
  kept: "You kept",
  passed: "Not for me:",
  note: "Private note",
  reply: "You replied",
  deleted: "You deleted",
  expired: "Auto-deleted",
  moved: "Moved",
  blocked: "You blocked this sender",
  unblocked: "You unblocked this sender",
  played_out: "You played out",
  shared: "You shared with a colleague",
};

export function History({
  events,
  currentTrackId,
  showSender,
}: {
  events: (EventRow & { track_title: string | null; sender_name?: string; actor_name?: string | null })[];
  currentTrackId?: number;
  showSender?: boolean;
}) {
  if (!events.length) return <p className="text-sm text-mute">No history yet.</p>;
  return (
    <ol className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className="flex gap-3">
          <span aria-hidden className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${e.type === "note" ? "bg-mute" : "bg-lime"}`} />
          <div className="min-w-0">
            <p>
              {showSender && e.sender_name && <span className="text-mute">{e.sender_name}: </span>}
              <span className="font-medium">{LABEL[e.type]}</span>
              {/* The open track's own entries don't repeat its title (owner, 18 Nov): "You kept · 10 Nov". */}
              {e.track_title && e.type !== "note" && e.type !== "reply" && e.track_id !== currentTrackId && (
                <span className="text-mute"> “{e.track_title}”</span>
              )}
              {e.track_title && e.track_id === currentTrackId && e.type !== "note" && e.type !== "reply" && <span className="text-mute"> this track</span>}
              {(e.type === "moved" || e.type === "submitted") && e.detail && <span className="text-mute"> {e.detail}</span>}
            </p>
            {(e.type === "note" || e.type === "reply") && (
              <p className="mt-1 whitespace-pre-wrap wrap-anywhere rounded-md bg-ink px-3 py-2 text-mute">{e.detail}</p>
            )}
            <p className="text-sm text-mute">
              {fmtDate(e.created_at)}
              {e.actor_name && <> · by {e.actor_name}</>}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
