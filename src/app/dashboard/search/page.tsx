import { requireUser } from "@/lib/auth";
import { q } from "@/lib/db";
import { DESK_COLUMN } from "../DeskLook";
import { SearchDesk } from "./SearchDesk";

export const metadata = { title: "Search — FloorTest" };

/** Search (new design, 19 Dec): the desk's own tracks and contacts, through the same search the pop-up used. */
export default async function Search() {
  const user = await requireUser();
  const any = await q.get<{ id: number }>("SELECT id FROM tracks WHERE user_id = ? AND deleted_at IS NULL LIMIT 1", user.id);
  return (
    <div data-desk-page className={`desk-look ${DESK_COLUMN} pb-8 pt-[max(0.5rem,env(safe-area-inset-top))] tab:pt-3.5 lg:pt-5`}>
      <h1 className="sr-only">Search</h1>
      <SearchDesk empty={!any} />
    </div>
  );
}
