import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
const isolated = process.env.ARCHIVE_SYNTHETIC === "1";
const base = isolated ? "http://127.0.0.1:8798" : "http://127.0.0.1:8787";
const generated = randomUUID();

test.beforeEach(async ({ context }) => {
  const password = isolated ? generated : process.env.ARCHIVE_TEST_PASSWORD;
  const status = await (
    await context.request.get(base + "/api/auth/status")
  ).json();
  if (isolated) expect(status.username).toEqual("sample.archive");
  if (!password)
    throw Error("Set ARCHIVE_TEST_PASSWORD to run populated archive tests.");
  const response = await context.request.post(
    base + "/api/auth/" + (isolated && status.setup ? "setup" : "login"),
    {
      headers: { Origin: base },
      data: { password },
    },
  );
  expect(response.status()).toBe(200);
});
test.afterEach(async ({ context }) => {
  await context.request.post(base + "/api/auth/logout", {
    headers: { Origin: base },
  });
});
test("archive API, ordering, range and search", async ({ context }) => {
  const request = context.request;
  const get = async (path: string) => {
    const r = await request.get(base + "/api/" + path);
    expect(r.ok()).toBe(true);
    return r.json();
  };
  const profile = await get("profile");
  expect(Boolean(profile.user.username)).toBe(true);
  const thread = (await get("threads")).items[0];
  const newest = (await get("records?thread=" + thread.id)).items;
  expect(newest.length).toBeGreaterThan(0);
  expect(
    newest.every(
      (r: { ts: number }, i: number) => !i || r.ts <= newest[i - 1].ts,
    ),
  ).toBe(true);
  const page = (await get("records?category=messages")).items;
  const next = (await get("records?category=messages&before=" + page.at(-1).id))
    .items;
  expect(new Set([...page, ...next].map((r) => r.id)).size).toBe(
    page.length + next.length,
  );
  expect((await get("records?q=the")).items.length).toBeGreaterThan(0);
  for (const kind of [
    "posts",
    "stories",
    "followers",
    "following",
    "saved_posts",
  ]) {
    const rows = (await get("records?category=" + kind)).items;
    expect(rows.length).toBeGreaterThan(0);
    if (kind === "stories" || kind === "posts") {
      const asset = JSON.parse(rows[0].media)[0];
      const res = await request.get(base + "/api/media/" + asset.id, {
        headers: { Range: "bytes=0-9" },
      });
      expect(res.status()).toBe(206);
      expect((await res.body()).length).toBe(10);
      expect(res.headers()["cache-control"]).toContain("no-store");
    }
  }
});
test("contact search ignores handle separators", async ({ page }) => {
  test.skip(!isolated, "Synthetic contacts only");
  await page.goto(base + "/#contacts/followers");
  const input = page.getByPlaceholder(/Search Followers/i);
  await input.fill("no_such_contact");
  await expect(page.getByText("Nothing found in this export.")).toBeVisible();
  await input.fill("@SKY BLUE42");
  await expect(page.locator(".row b")).toHaveText("sky.b_l.u.e_42");
  await page.getByRole("button", { name: "Following", exact: true }).click();
  const following = page.getByPlaceholder(/Search Following/i);
  await following.fill("no_such_contact");
  await expect(page.getByText("Nothing found in this export.")).toBeVisible();
  await following.fill("yblu");
  await expect(page.locator(".row b")).toHaveText("sky.b_l.u.e_42");
  for (const q of ["skyblue42", "@Sky.B_l.u.e_42", "BLuE", "yblu"]) {
    const response = await page.request.get(
      base + "/api/records?q=" + encodeURIComponent(q),
    );
    expect(
      (await response.json()).items
        .map((r: { category: string }) => r.category)
        .sort(),
    ).toEqual(["followers", "following"]);
  }
});

for (const width of [1360, 820, 390])
  test("layout " + width, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("console", (m) => {
      if (m.type() === "error")
        errors.push(
          "console " +
            (m
              .text()
              .match(
                /net::[A-Z_]+|status of [0-9]+|Minified React error #[0-9]+/,
              )?.[0] ?? "unexpected") +
            " " +
            new URL(page.url()).hash.split("/")[0],
        );
    });
    await page.setViewportSize({ width, height: 850 });
    await page.goto(base);
    await expect(page.locator("nav")).toBeVisible();
    const mark = page.locator(".wordmark:visible");
    if (width === 820) {
      await expect(mark).toHaveCount(0);
    } else {
      await expect(mark).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const title = await mark.locator("span").boundingBox();
      const subtitle = await mark.locator("small").boundingBox();
      if (!title || !subtitle) throw new Error("Wordmark is hidden");
      expect(subtitle.x).toBeCloseTo(title.x, 1);
      expect(subtitle.y).toBeGreaterThanOrEqual(title.y + title.height);
      await expect(mark.locator("small")).toHaveText("Archive");
    }
    for (const [path, selector] of [
      ["home", ".dashboard .insights"],
      ["profile", ".tiles button"],
      ["stories", ".tiles button"],
      ["messages", ".thread"],
      ["saved", ".row"],
      ["activity", ".row"],
      ["settings", "details"],
    ]) {
      await page.goto(base + "/#" + path);
      await page.locator(selector).first().waitFor({ timeout: 12000 });
      if (path === "settings") {
        await expect(page.getByText(/Apify API key is missing/)).toBeVisible();
        await expect(page.getByText("Try one profile")).toHaveCount(0);
      }
      if (path === "messages") {
        await page.locator(".thread").first().click();
        await page.locator(".bubblewrap").first().waitFor();
      }
      await page.waitForTimeout(350);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      if (["messages", "profile", "home"].includes(path))
        await page.screenshot({
          path: ".private/" + path + width + ".png",
          style:
            "img,video{filter:blur(32px)} body *:not(svg):not(path):not(button):not(nav *){text-shadow:0 0 9px #888;-webkit-text-fill-color:transparent} input{visibility:hidden}",
        });
    }
    expect(errors).toEqual([]);
  });
test("dashboard memories, shortcuts and search", async ({ page }) => {
  test.skip(!isolated, "Synthetic dashboard only");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(base);
  await expect(page.getByRole("heading", { name: "Home" })).toHaveCount(0);
  await expect(page.locator(".dash-recent .thread")).toHaveCount(1);
  await expect(page.locator(".shortcuts a")).toHaveCount(6);
  await expect(page.locator(".insights")).toContainText("100 messages");
  await expect(page.locator(".memory-link")).toBeVisible();
  await expect(page.locator(".memory-card h2")).toHaveText("On this day");
  await expect(page.locator(".memory-link img")).toBeVisible();
  await page.locator(".memory-link").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const first = await (await page.request.get(base + "/api/memory")).json();
  expect(first.item.category).toBe("stories");
  const second = await (
    await page.request.get(base + "/api/memory?skip=" + first.item.id)
  ).json();
  expect(second.item.id).not.toEqual(first.item.id);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/memory?skip=")),
    page.getByRole("button", { name: "Shuffle memories" }).click(),
  ]);
  await page.locator('.shortcuts a[href="#activity/likes"]').click();
  await expect(page.locator(".row small").first()).toContainText("Liked posts");
  await page.goBack();
  await page.locator(".dash-search input").fill("skyblue42");
  await page.getByRole("button", { name: "Search archive" }).click();
  await expect(page.getByPlaceholder("Search the archive")).toHaveValue(
    "skyblue42",
  );
  await expect(page.locator(".row")).toHaveCount(2);
  expect(page.url()).not.toContain("skyblue42");
});
test("calendar, fullscreen and back navigation", async ({ page }) => {
  await page.goto(base + "/#stories");
  await page.locator(".calendar summary").click();
  await page.locator(".calendar div button:enabled").first().click();
  const count = await page.locator(".calendar .picked").getAttribute("title");
  await expect(page.locator(".tiles button")).toHaveCount(
    Number(count?.split(" ")[0]),
  );
  await page.locator(".tiles button").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
