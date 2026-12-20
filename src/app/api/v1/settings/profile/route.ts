import { revalidatePath } from "next/cache";
import { cleanText } from "@/lib/clean-text";
import { fail, json, readJsonObject, V1_MAX_BODY } from "@/lib/api-v1";
import { CHECK_SETTINGS, profileView, settingsUser, str } from "@/lib/app-settings";
import { isAccountType } from "@/lib/account-types";
import { resetVerified } from "@/lib/accounts";
import { audit } from "@/lib/audit";
import { q, USER_COLUMNS, type User } from "@/lib/db";
import { readProfileLinks, ROLE_LINE_MAX, saveProfile, savePublicPage } from "@/lib/settings-save";
import { MAX_LINKS, readLinks } from "@/lib/socials";

export const runtime = "nodejs";

const fresh = async (id: number) => (await q.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, id))!;

/** GET the signed-in person's profile and public page (board #212). The link name is read-only in the app. */
export async function GET(req: Request) {
  const u = await settingsUser(req, "app_settings_read", 600);
  if (u instanceof Response) return u;
  return json(profileView(u));
}

/**
 * POST any of { firstName, lastName, name, kind, kindNote, roleLine, pageStyle, links: [{ platform, url }] }: the
 * website's Settings rules (updateSettings, updatePublicPage), on the person's own account only. Missing keys keep
 * their value; other keys are ignored.
 */
export async function POST(req: Request) {
  const u = await settingsUser(req, "app_settings_profile", 30);
  if (u instanceof Response) return u;
  const b = await readJsonObject(req, V1_MAX_BODY);
  if (b === "too big") return fail("That's too much to send.", 413);
  if (!b) return fail("Bad request", 400);
  const firstIn = str(b.firstName, 60);
  const lastIn = str(b.lastName, 60);
  const nameIn = str(b.name, 80);
  const noteIn = str(b.kindNote, 80);
  const roleIn = str(b.roleLine, ROLE_LINE_MAX);
  const styleIn = b.pageStyle;
  const kindIn = b.kind;
  const linksIn = b.links;
  if ([firstIn, lastIn, nameIn, noteIn, roleIn].includes(null)) return fail(CHECK_SETTINGS, 400);
  if (kindIn !== undefined && !isAccountType(kindIn)) return fail(CHECK_SETTINGS, 400);
  if (styleIn !== undefined && styleIn !== "classic" && styleIn !== "stage") return fail(CHECK_SETTINGS, 400);
  const linkList = linksIn === undefined ? undefined : Array.isArray(linksIn) && linksIn.length <= MAX_LINKS * 2 ? linksIn : null;
  if (linkList === null || linkList?.some((l) => !l || typeof l !== "object" || typeof l.platform !== "string" || typeof l.url !== "string")) return fail(CHECK_SETTINGS, 400);

  const profileTouched = [firstIn, lastIn, nameIn, noteIn, kindIn].some((v) => v !== undefined);
  if (profileTouched) {
    // The same trimming and limits as the website's updateSettings.
    const firstName = cleanText(firstIn ?? u.first_name ?? "", 60);
    const lastName = cleanText(lastIn ?? u.last_name ?? "", 60);
    if (!firstName || !lastName) return fail("Add your first name and surname.", 400);
    const name = cleanText(nameIn ?? u.name, 80) || u.handle;
    const kind = isAccountType(kindIn) ? kindIn : u.kind;
    const kindNote = cleanText(noteIn ?? u.kind_note ?? "", 80);
    const unsaved = await saveProfile(u.actor_id, u.id, { name, firstName, lastName, kind, kindNote, tools: u.tools });
    if (unsaved) return fail(unsaved, 500);
    // As updateSettings: an old name that only lost a double space isn't a new name.
    if (name !== (cleanText(u.name, 80) || u.handle)) {
      await resetVerified(q, u.id);
      await audit(u.id, "settings_updated", name);
    }
  }
  if (roleIn !== undefined || styleIn !== undefined || linkList !== undefined) {
    const links = linkList === undefined ? null : readProfileLinks(linkList.map((l) => l.platform), linkList.map((l) => l.url));
    if (links && "error" in links) return fail(links.error, 400);
    const style = styleIn === "stage" || (styleIn === undefined && u.page_style === "stage") ? "stage" : "classic";
    await savePublicPage(u.id, u.links, { style, roleLine: roleIn ?? u.role_line ?? "", links: links ?? readLinks(u.links) });
    await audit(u.id, "page_updated", style === "stage" ? "Stage style" : "Classic style");
    revalidatePath(`/${u.handle}`);
  }
  return json(profileView(await fresh(u.id)));
}
