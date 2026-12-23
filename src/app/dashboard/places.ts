/** The desk's five places, in the order of the menu, the phone tabs and the keys ⌘1 to ⌘5. */
export type Place = { href: string; label: string; icon: "floor" | "collections" | "queue" | "prepare" | "send"; here: (path: string) => boolean };

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

const PLACES: Place[] = [
  { href: "/dashboard/floor", label: "Floor", icon: "floor", here: (p) => p === "/dashboard/floor" },
  { href: "/dashboard/collections", label: "Collections", icon: "collections", here: (p) => under(p, "/dashboard/collections") || under(p, "/dashboard/projects") },
  { href: "/dashboard/review", label: "Queue", icon: "queue", here: (p) => p === "/dashboard/review" },
  { href: "/dashboard/prepare", label: "Prepare", icon: "prepare", here: (p) => under(p, "/dashboard/prepare") || under(p, "/dashboard/played-out") },
  { href: "/dashboard/send", label: "Send", icon: "send", here: (p) => under(p, "/dashboard/send") },
];

/** Send is there only for someone who may send from this desk (never a member on a team's desk). */
export const placesFor = (canSend: boolean) => (canSend ? PLACES : PLACES.filter((p) => p.icon !== "send"));

/** One list for the tablet/desktop sidebar and the phone's Floor card. */
const MORE = [
  { href: "/dashboard/contacts", label: "Contacts", icon: "people" },
  { href: "/dashboard/activity", label: "Activity", icon: "activity" },
  { href: "/dashboard/analytics", label: "Analytics", icon: "bars" },
  { href: "/dashboard/how-it-works", label: "How it works", icon: "help" },
] as const;

export function morePlacesFor(canViewAnalytics: boolean) {
  return MORE.filter((p) => canViewAnalytics || p.href !== "/dashboard/analytics");
}
