import { test, expect, type Page } from "@playwright/test";

const QA_MINT = process.env.QA_MINT ?? "";
const PAGES = [
  ["/", "Give every token a heartbeat."],
  ["/how-it-works", "Turn creator fees into a working treasury."],
  ["/engine", "Autonomous market operations, made simple."],
  ["/terminal", "Live Terminal"],
  ["/explore", "Explore Pulse Tokens"],
  ["/launch", "Launch a token with Pulse"],
  ["/docs", "Pulse documentation"],
] as const;
const WIDTHS = [375, 390, 430, 768, 1024, 1440];

async function noHorizontalOverflow(page: Page) {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(o, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

for (const [path, heading] of PAGES) {
  test(`${path} renders its heading with no console errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && !/favicon|_rsc/.test(m.text()) && errors.push(m.text()));
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    expect(errors).toEqual([]);
  });
  for (const w of WIDTHS) {
    test(`${path} has no horizontal overflow at ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(path);
      await page.waitForTimeout(400);
      await noHorizontalOverflow(page);
    });
  }
}

test("primary navigation reaches every section", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary" });
  for (const [label, url] of [["How It Works", "/how-it-works"], ["Engine", "/engine"], ["Terminal", "/terminal"], ["Explore", "/explore"], ["Launch Token", "/launch"]] as const) {
    await nav.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`${url}$`));
    await expect(nav.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
  }
});

test("mobile menu opens, navigates and closes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const btn = page.getByRole("button", { name: "Open menu" });
  await btn.click();
  await expect(page.getByRole("navigation", { name: "Mobile" })).toBeVisible();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("link", { name: "Explore" }).click();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page.getByRole("navigation", { name: "Mobile" })).toBeHidden();
});

test("home stats never show invented numbers when nothing is live", async ({ page }) => {
  await page.goto("/");
  const strip = page.getByRole("region", { name: "Pulse treasury" });
  await expect(strip).toBeVisible();
  const text = await strip.innerText();
  if (/Prelaunch/.test(text)) expect(text).not.toMatch(/\d+\.\d+ SOL/);
});

test("explore search and filters work", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/explore");
  const tabs = page.getByRole("tablist", { name: "Filter tokens" });
  for (const name of ["Newest", "Treasury", "Volume", "Active", "All"]) {
    await tabs.getByRole("tab", { name, exact: true }).click();
    await expect(tabs.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
  }
  await page.getByRole("searchbox").fill("zzzz-no-such-token");
  await expect(page.getByText(/No tokens (match|yet)/)).toBeVisible();
});

test("terminal timeframe switching and Solscan links", async ({ page }) => {
  test.skip(!QA_MINT, "needs a seeded QA database");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/terminal?mint=${QA_MINT}`);
  const tf = page.getByRole("tablist", { name: "Timeframe" });
  for (const t of ["1M", "5M", "15M", "1H", "4H", "1D"]) {
    await tf.getByRole("tab", { name: t, exact: true }).click();
    await expect(tf.getByRole("tab", { name: t, exact: true })).toHaveAttribute("aria-selected", "true");
  }
  const link = page.locator('a[href^="https://solscan.io/tx/"]').first();
  await expect(link).toHaveAttribute("href", /cluster=devnet/);
  await expect(link).toHaveAttribute("rel", /noopener/);
  // Treasury vs organic filter
  await page.getByRole("button", { name: "treasury" }).click();
  await expect(page.getByRole("button", { name: "treasury" })).toHaveAttribute("aria-pressed", "true");
});

test("token page: copy button and external links", async ({ page, context }) => {
  test.skip(!QA_MINT, "needs a seeded QA database");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/token/${QA_MINT}`);
  await page.getByRole("button", { name: "Copy contract address" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(QA_MINT);
  // Pump.fun and DEX Screener only index mainnet; on devnet they're hidden.
  await expect(page.getByRole("link", { name: /Pump\.fun/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Solscan/ }).first()).toHaveAttribute("href", /cluster=devnet/);
});

test("token page: shows the treasury's pool position", async ({ page }) => {
  test.skip(!QA_MINT, "needs a seeded QA database");
  await page.goto(`/token/${QA_MINT}`);
  const block = page.getByRole("heading", { name: "Pool position" }).locator("..").locator("..");
  await expect(block).toBeVisible({ timeout: 20_000 });
  await expect(block.getByText("0.025 SOL")).toBeVisible();
  await expect(block.getByText("match the chain")).toBeVisible();
  await expect(block.getByText(/0\.47%/)).toBeVisible();
});

test("token page: trade box switches sides and asks for a wallet", async ({ page }) => {
  test.skip(!QA_MINT, "needs a seeded QA database");
  await page.goto(`/token/${QA_MINT}`);
  const trade = page.getByRole("region", { name: "Trade" });
  await expect(trade).toBeVisible();
  await trade.getByRole("button", { name: "Sell" }).click();
  await expect(trade.getByRole("button", { name: "Sell" })).toHaveAttribute("aria-pressed", "true");
  // No wallet extension in the test browser: it offers to open the page in a wallet app.
  await expect(trade.getByRole("link", { name: "Open in Phantom" })).toHaveAttribute("href", /^https:\/\/phantom\.app\/ul\/browse\//);
});

test("unknown or malformed token routes 404", async ({ page }) => {
  const r = await page.goto("/token/not-a-mint");
  expect(r?.status()).toBe(404);
});

test("launch wizard checks each step, the allocation, and asks for a wallet", async ({ page }) => {
  await page.goto("/launch");
  const next = page.getByRole("button", { name: "Continue" });
  await next.click();
  await expect(page.getByText("Use 1 to 32 characters.")).toBeVisible(); // step 1 refuses to move on empty
  await page.getByLabel("Token name").fill("Test Coin");
  await page.getByLabel("Ticker").fill("TEST");
  await page.locator('input[name="image"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082", "hex") });
  await next.click();
  await expect(page.locator('[aria-current="step"]')).toContainText("Configuration");
  await page.getByLabel("Buybacks share in percent").fill("90");
  await expect(page.getByText("Total 150%")).toBeVisible();
  await next.click();
  await expect(page.getByText(/They need to add up to 100%/)).toBeVisible(); // can't continue past a bad split
  await page.getByLabel("Buybacks share in percent").fill("40");
  await next.click();
  await expect(page.locator('[aria-current="step"]')).toContainText("Launch");
  await page.getByRole("button", { name: /Connect wallet to continue/ }).click();
  await expect(page.locator(".wallet-adapter-modal")).toBeVisible();
});

test("reduced motion: mascots and coins hold still", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/");
  const r = await page.evaluate(() => ({
    breathe: getComputedStyle(document.querySelector(".breathe")!).animationIterationCount,
    coins: getComputedStyle(document.querySelector(".coin-run")!).display,
  }));
  expect(r.breathe).toBe("1");
  expect(r.coins).toBe("none");
  await ctx.close();
});

test("keyboard: wizard Enter continues and focus lands on the new step; tabs follow arrow keys", async ({ page }) => {
  await page.goto("/launch");
  await page.getByLabel("Token name").fill("Key Coin");
  await page.getByLabel("Ticker").fill("KEY");
  await page.locator('input[name="image"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("89504e47", "hex") });
  await page.getByLabel("Ticker").press("Enter");
  await expect(page.locator('[aria-current="step"]')).toContainText("Configuration");
  await expect(page.getByRole("heading", { name: "Step 2 of 3: Configuration" })).toBeFocused();

  await page.goto("/explore");
  const all = page.getByRole("tablist", { name: "Filter tokens" }).getByRole("tab", { name: "All", exact: true });
  await all.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Newest", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Newest", exact: true })).toBeFocused();
});
