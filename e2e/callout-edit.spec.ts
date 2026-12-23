import { expect, logIn, test } from "./fixtures";

/**
 * Editing a callout (owner, 16 Nov): once the form is open there's no Edit button to tap again; Save and Cancel sit at
 * the end, after the artwork, and both close the pop-up.
 */
test("the callout edit pop-up ends with Save and Cancel, after the artwork, and both close it", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections/2");
  // Edit callout is inside "About this callout", which starts folded: open it as a person would.
  await page.getByRole("button", { name: /to review · .* received/ }).click();

  await page.getByRole("button", { name: "Edit callout" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Edit callout");
  // One way to do each thing: the pop-up holds only the form (no second Edit, no Open that leads back to this page).
  await expect(dialog.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Open collection" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Send new tracks here" })).toHaveCount(0);
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const art = dialog.getByText("Artwork (optional)");
  await expect(save).toBeVisible();
  expect((await save.boundingBox())!.y).toBeGreaterThan((await art.boundingBox())!.y);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  // Save keeps the name as it is (other specs use it) and closes the pop-up once it has saved.
  await page.getByRole("button", { name: "Edit callout" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("deleting a callout says callout, and needs its name typed first", async ({ page }) => {
  await logIn(page, "demo@floortest.test");
  await page.goto("/dashboard/collections/2");
  const zone = page.getByRole("region", { name: "Delete this callout" });
  await zone.getByRole("button", { name: "Delete…" }).click();
  await expect(zone.getByRole("button", { name: "Delete callout" })).toBeDisabled();
  // Nothing is typed, so nothing is deleted: other specs use this callout.
  await zone.getByRole("button", { name: "Cancel" }).click();
  await expect(zone.getByRole("button", { name: "Delete callout" })).toHaveCount(0);
});
