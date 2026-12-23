/**
 * What the pages say about the desk's link (owner, 23 Dec). On your own desk it is "your link". On a team's desk it is
 * named by the desk, in full, so nobody pauses the team's link thinking it is their own. `desk` is the team desk's
 * name, or null on your own desk.
 */
export type TeamDesk = string | null;

/** The open desk's name when it isn't this person's own; null when it is. */
export const teamDesk = (user: { id: number; actor_id: number; name: string }): TeamDesk => (user.actor_id === user.id ? null : user.name);

/** Names the link: "Your link", or "Ama Serwaa's link". For a line that says it is paused, or which link it is. */
export const linkName = (desk: TeamDesk) => (desk ? `${desk}'s link` : "Your link");
/** Any other line about it, mid-sentence: "your link", or "the link". */
export const theLink = (desk: TeamDesk) => (desk ? "the link" : "your link");

export const linkCopied = (desk: TeamDesk) => `${desk ? "The" : "Your"} link is copied. Paste it anywhere.`;
export const linkNotCopied = (desk: TeamDesk, address: string) => `Couldn't copy. ${desk ? "The" : "Your"} link is ${address}`;
export const linkUnchanged = (desk: TeamDesk) => `${desk ? "The" : "Your"} link didn't change. Check your connection and try again.`;
export const linkPausedNotice = (desk: TeamDesk) => `${linkName(desk)} is paused. Turn it back on in Settings`;

/** The line under the Floor's switch. */
export const linkState = (desk: TeamDesk, paused: boolean) =>
  paused
    ? `Paused. Senders see ${desk ? `${desk} is` : "you're"} on a break`
    : desk
      ? "Open. Anyone with the link can send tracks."
      : "Open. Anyone with your link can send you tracks.";

/** The Pause row in Settings: its name, the line under it, and its message form. `until` is the return date, if any. */
export const pauseWords = (desk: TeamDesk, { paused, until }: { paused: boolean; until: string | null }) => {
  const who = desk ? `${desk} is` : "you're";
  return {
    title: `Pause ${desk ? `${desk}'s` : "your"} link`,
    status: !paused ? `Senders see ${who} on a break` : until ? `Back on ${until} · senders see ${who} away` : `Senders see ${who} away`,
    field: `Message on ${theLink(desk)}`,
    saved: desk ? "Saved. The link shows the message." : "Saved. Your link shows your message.",
  };
};
