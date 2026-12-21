import { expect, test, signUp } from "./fixtures";

/**
 * The tour: a new account's Floor shows Getting started and no pop-up (new design, 19 Dec); How FloorTest works, opened
 * from the Floor, plays all six cards any time.
 */
const stamp = Date.now().toString(36);
const desk = { handle: `tour${stamp}`, email: `tour+${stamp}@example.test`, password: "Correct-Horse-Battery-77" };

test("a new account gets no pop-up, and How FloorTest works plays the tour", async ({ page }) => {
  await signUp(page, { kind: "DJ", first: "Tove", last: "Fresh", handle: desk.handle, email: desk.email, password: desk.password });

  await expect(page.getByRole("heading", { name: /Tove/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "How it works" }).click();
  await page.waitForURL(/\/dashboard\/how-it-works/);
  await page.getByRole("button", { name: "Take the tour" }).click();
  const tour = page.getByRole("dialog", { name: "Your link is your inbox" });
  await expect(tour.getByText("Step 1 of 6")).toBeVisible();
  for (const title of ["The Floor shows what needs you", "Keep or Not for me", "Collections for callouts", "Take kept tracks to your set", "Share your link"]) {
    await page.getByRole("dialog").getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  }
  await expect(page.getByRole("dialog").getByText("Step 6 of 6")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Share your link" }).click();
  await page.waitForURL(/\/dashboard\/floor/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
