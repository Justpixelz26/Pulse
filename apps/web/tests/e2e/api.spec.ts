import { test, expect } from "@playwright/test";

test("API rejects malformed mints", async ({ request }) => {
  for (const path of ["/api/tokens/abc/activity", "/api/tokens/abc/candles", "/api/metadata/abc", "/api/images/abc"]) {
    expect((await request.get(path)).status(), path).toBe(400);
  }
});

test("candles rejects unknown timeframes", async ({ request }) => {
  const r = await request.get("/api/tokens/11111111111111111111111111111111/candles?tf=7m");
  expect(r.status()).toBe(400);
});

test("unregistered token activity is 404 (or prelaunch without a database)", async ({ request }) => {
  const r = await request.get("/api/tokens/11111111111111111111111111111111/activity");
  expect([404, 200]).toContain(r.status());
  if (r.status() === 200) expect((await r.json()).state).toBe("prelaunch");
});

test("admin actions require a session", async ({ request, baseURL }) => {
  const r = await request.post("/api/admin/control", { headers: { origin: baseURL! }, data: { action: "pause", scope: "global", reason: "x" } });
  expect(r.status()).toBe(401);
});

test("admin actions refuse cross-site requests", async ({ request }) => {
  const r = await request.post("/api/admin/control", { headers: { origin: "https://evil.example" }, data: { action: "pause", scope: "global" } });
  expect(r.status()).toBe(403);
  const l = await request.post("/api/admin/login", { headers: { origin: "https://evil.example" }, data: { password: "x" } });
  expect(l.status()).toBe(403);
});

test("admin login rejects a wrong password and rate-limits", async ({ request, baseURL }) => {
  const h = { origin: baseURL!, "x-real-ip": `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await request.post("/api/admin/login", { headers: h, data: { password: "wrong-password" } })).status());
  expect(codes.slice(0, 5).every((c) => c === 401 || c === 503)).toBe(true);
  expect(codes.at(-1)).toBe(429);
});

test("launch prepare validates input before touching the chain", async ({ request }) => {
  const r = await request.post("/api/launch/prepare", { multipart: { wallet: "nope", mint: "nope" } });
  expect([400, 503]).toContain(r.status());
});

test("security headers are set", async ({ request }) => {
  const r = await request.get("/");
  expect(r.headers()["x-frame-options"]).toBe("DENY");
  expect(r.headers()["x-content-type-options"]).toBe("nosniff");
  expect(r.headers()["x-powered-by"]).toBeUndefined();
});
