import { revalidatePath } from "next/cache";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { CHECK_SETTINGS, deskSettingsUser, profileView, str } from "@/lib/app-settings";
import { audit } from "@/lib/audit";
import { q, USER_COLUMNS, type User } from "@/lib/db";
import { readProfileLinks, ROLE_LINE_MAX, savePublicPage } from "@/lib/settings-save";
import { MAX_LINKS, readLinks } from "@/lib/socials";

export const runtime = "nodejs";

const fresh = async (id: number) => (await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, id))!;
const pageView = (u: User) => {
  const { roleLine, pageStyle, links } = profileView(u);
  return { handle: u.handle, roleLine, pageStyle, links };
};

/** GET the public link page of the desk being worked on: owner or A&R / Admin, as the website's updatePublicPage. */
export async function GET(req: Request) {
  const d = await deskSettingsUser(req, "app_settings_read", 600);
  if (d instanceof Response) return d;
  return json(pageView(d));
}

/**
 * POST any of { roleLine, pageStyle, links: [{ platform, url }] } for the desk being worked on, with the website's
 * rules (updatePublicPage). Missing keys keep their value; other keys are ignored.
 */
export async function POST(req: Request) {
  const d = await deskSettingsUser(req, "app_settings_link_page", 30);
  if (d instanceof Response) return d;
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail("Bad request", 400);
  const roleIn = str(b.roleLine, ROLE_LINE_MAX);
  const styleIn = b.pageStyle;
  const linksIn = b.links;
  if (roleIn === null) return fail(CHECK_SETTINGS, 400);
  if (styleIn !== undefined && styleIn !== "classic" && styleIn !== "stage") return fail(CHECK_SETTINGS, 400);
  const linkList = linksIn === undefined ? undefined : Array.isArray(linksIn) && linksIn.length <= MAX_LINKS * 2 ? linksIn : null;
  if (linkList === null || linkList?.some((l) => !l || typeof l !== "object" || typeof l.platform !== "string" || typeof l.url !== "string")) return fail(CHECK_SETTINGS, 400);
  if (roleIn === undefined && styleIn === undefined && linkList === undefined) return json(pageView(d));
  const links = linkList === undefined ? null : readProfileLinks(linkList.map((l) => l.platform), linkList.map((l) => l.url));
  if (links && "error" in links) return fail(links.error, 400);
  const style = styleIn === "stage" || (styleIn === undefined && d.page_style === "stage") ? "stage" : "classic";
  await savePublicPage(d.id, d.links, { style, roleLine: roleIn ?? d.role_line ?? "", links: links ?? readLinks(d.links) });
  await audit(d.id, "page_updated", style === "stage" ? "Stage style" : "Classic style");
  revalidatePath(`/${d.handle}`);
  return json(pageView(await fresh(d.id)));
}
