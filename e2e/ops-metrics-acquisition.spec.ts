import { expect, test } from "./fixtures";
import { opsLogIn } from "./ops-login";

test("Ops acquisition metrics remain readable across periods and phone width", async ({ page }) => {
  await opsLogIn(page);
  await page.goto("/admin/metrics");

  await expect(page.getByRole("heading", { name: "Search acquisition" })).toBeVisible();
  await expect(page.getByText("Search landing sessions")).toBeVisible();
  await expect(page.getByText("Not unique people or Google Search clicks.")).toBeVisible();
  await page.getByRole("navigation", { name: "Metrics sections" }).getByRole("link", { name: "Acquisition" }).click();
  await expect(page).toHaveURL(/#acquisition-h$/);

  await page.getByRole("link", { name: "Last 3 months" }).click();
  await expect(page).toHaveURL(/\bp=3m\b/);
  await expect(page.getByRole("heading", { name: "Search acquisition" })).toBeVisible();
  await page.getByRole("link", { name: "Explore visits" }).click();
  await expect(page).toHaveURL(/\/admin\/visits/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/metrics");
  await expect(page.getByRole("heading", { name: "Search acquisition" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow, "Metrics should not scroll sideways on a narrow phone").toBe(false);
});
