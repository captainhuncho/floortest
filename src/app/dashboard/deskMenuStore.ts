/** Whether the tablet's slide-in menu is open, and on which page: following a link closes it, because the page it was
 *  opened on is no longer the current one. The Menu button and the menu are separate pieces of the desk layout. */
let openOn: string | null = null;
const listeners = new Set<() => void>();

export function setDeskMenu(path: string | null) {
  if (openOn === path) return;
  openOn = path;
  listeners.forEach((l) => l());
}
export const subscribeDeskMenu = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const deskMenuPath = () => openOn;
