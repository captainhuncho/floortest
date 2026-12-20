/** Turns "Email Terms copies" on or off (off by default), as an admin would in Feature switches. */
export async function termsCopies(on: boolean) {
  const { q, now } = await import("../src/lib/db");
  const { setSwitch } = await import("../src/lib/switches");
  const email = "terms-copies-admin@example.test";
  await q.run("INSERT INTO users (email, password_hash, name, handle, plan, kind, tz, created_at) VALUES (?, 'h', 'Admin', 'termscopiesadmin', 'free', 'label', 'UTC', ?) ON CONFLICT DO NOTHING", email, now());
  const admin = (await q.get<{ id: number }>("SELECT id FROM users WHERE email = ?", email))!.id;
  return setSwitch("terms_copies", on, admin);
}
