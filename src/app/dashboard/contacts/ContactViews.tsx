import Link from "next/link";
import { SEG, segTab } from "@/components/Kit";

export type ContactView = { q?: string; show?: string; sort?: string; from?: string; tab?: string; limit?: string };

// Only carry list filters. A link back must always stay inside this desk's Contacts.
export function contactLinks(view: ContactView) {
  const filters = new URLSearchParams();
  if (view.q) filters.set("q", view.q.slice(0, 100));
  if (view.show) filters.set("show", view.show);
  if (view.sort) filters.set("sort", view.sort);
  const people = new URLSearchParams(filters);
  if (view.limit) people.set("n", view.limit);
  const messages = new URLSearchParams(filters);
  if (view.limit) messages.set("n", view.limit);
  messages.set("tab", "messages");
  if (view.from) messages.set("from", view.from);
  if (view.limit) filters.set("limit", view.limit);
  if (view.from) filters.set("from", view.from);
  if (view.tab === "messages") filters.set("tab", "messages");
  function contact(id: number, track?: number | null, message?: string, count?: number) {
    const params = new URLSearchParams(filters);
    // Client navigation scrolls to the fragment without reliably setting CSS :target.
    if (message) params.set("message", message);
    if (track) params.set("track", String(track));
    if (count) params.set("n", String(count));
    return `/dashboard/contacts/${id}${params.size ? `?${params}` : ""}${message ? `#message-${message}` : ""}`;
  }
  return {
    people: `/dashboard/contacts${people.size ? `?${people}` : ""}`,
    messages: `/dashboard/contacts?${messages}`,
    contact,
  };
}

export function ContactViews({ view }: { view: ContactView }) {
  const links = contactLinks(view);
  const tab = view.tab === "messages" ? "messages" : "people";
  return (
    <nav aria-label="Contacts view" className={`${SEG} flex`}>
      {(["people", "messages"] as const).map((key) => (
        <Link key={key} href={links[key]} aria-current={tab === key ? "page" : undefined}
          className={`${segTab(tab === key)} flex-1 pointer-coarse:min-h-11`}>
          {key === "people" ? "People" : "Messages"}
        </Link>
      ))}
    </nav>
  );
}
