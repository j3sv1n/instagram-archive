import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
const base = "http://127.0.0.1:8799";
test("setup, lock, rotate, revoke, throttle, logout", async ({
  browser,
  page,
}) => {
  test.setTimeout(65000);
  const pass = randomBytes(20).toString("hex"),
    changed = randomBytes(20).toString("hex");
  const api = page.request;
  const status = await (await api.get(base + "/api/auth/status")).json();
  expect(status.username).toBe("sample.archive");
  expect(status.setup).toBe(true);
  for (const endpoint of [
    "profile",
    "dashboard",
    "memory",
    "threads",
    "records",
    "media/" + "a".repeat(64),
    "portraits/status",
  ])
    expect((await api.get(base + "/api/" + endpoint)).status()).toBe(401);
  const post = (action: string, data: object) =>
    api.post(base + "/api/auth/" + action, { headers: { Origin: base }, data });
  expect((await post("setup", { password: "short" })).status()).toBe(400);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/status", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(base);
  const splash = page.getByRole("status", {
    name: "Loading Instagram Archive",
  });
  await expect(splash).toBeVisible();
  await expect(splash.locator("small")).toHaveText("Archive");
  release();
  await expect(page.getByText("@sample.archive")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Instagram Archive" }),
  ).toBeVisible();
  await page.getByLabel("New password", { exact: true }).fill(pass);
  await page.getByLabel("Confirm new password").fill("different password");
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Confirm new password").fill(pass);
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.locator("nav")).toBeVisible();
  expect((await post("setup", { password: changed })).status()).toBe(409);
  expect((await api.get(base + "/api/records?before=invalid")).status()).toBe(
    400,
  );
  expect((await api.get(base + "/api/media/no")).status()).toBe(404);
  expect((await api.get(base + "/api/records")).status()).toBe(200);
  expect(
    (
      await api.post(base + "/api/portraits/link", {
        headers: { Origin: base },
        data: { id: "a".repeat(64), handle: "@demo" },
      })
    ).status(),
  ).toBe(200);
  expect(
    (await (await api.get(base + "/api/threads")).json()).items[0].handle,
  ).toBe("demo");
  expect(
    (await (await api.get(base + "/api/portraits/status")).json()).total,
  ).toBe(1);
  expect(
    (
      await post("change", { current: "incorrect password", password: changed })
    ).status(),
  ).toBe(401);
  const cookie = (await page.context().cookies()).find(
    (x) => x.name === "archive_session",
  );
  const expired = await browser.newContext();
  if (cookie)
    await expired.addCookies([
      { ...cookie, expires: Math.floor(Date.now() / 1000) - 1 },
    ]);
  expect((await expired.request.get(base + "/api/profile")).status()).toBe(401);
  await expired.close();
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Strict");
  const other = await browser.newContext();
  const login = await other.request.post(base + "/api/auth/login", {
    headers: { Origin: base },
    data: { password: pass },
  });
  expect(login.status()).toBe(200);
  expect((await other.request.get(base + "/api/threads")).status()).toBe(200);
  await page.goto(base + "/#settings");
  await page.getByText("Change password", { exact: true }).first().click();
  await page.getByLabel("Current password").fill(pass);
  await page.getByLabel("New password", { exact: true }).fill(changed);
  await page.getByLabel("Confirm new password").fill(changed);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText(/Password changed/)).toBeVisible();
  expect((await other.request.get(base + "/api/profile")).status()).toBe(401);
  await other.close();
  expect((await api.get(base + "/api/profile")).status()).toBe(200);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  expect((await api.get(base + "/api/profile")).status()).toBe(401);
  expect((await post("login", { password: pass })).status()).toBe(401);
  await page.getByLabel("Password", { exact: true }).fill(changed);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.locator("nav")).toBeVisible();
  await post("logout", {});
  for (let i = 0; i < 5; i++)
    expect((await post("login", { password: pass })).status()).toBe(401);
  expect((await post("login", { password: pass })).status()).toBe(429);
});
