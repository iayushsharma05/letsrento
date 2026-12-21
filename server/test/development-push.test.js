const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const loadDevelopmentPushKeys = require("../config/developmentPush");

function temporaryKeyFile(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "letsrento-push-"));
  const file = path.join(directory, ".env.push.local");
  t.after(() => {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(directory);
  });
  return file;
}

test("local Web Push reuses the same keys after restarting with blank settings", async (t) => {
  const file = temporaryKeyFile(t);
  const first = { NODE_ENV: "development", VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "" };
  await loadDevelopmentPushKeys(first, file);
  assert.ok(first.VAPID_PUBLIC_KEY && first.VAPID_PRIVATE_KEY);
  const webPush = await import("web-push");
  webPush.setVapidDetails("mailto:test@example.com", first.VAPID_PUBLIC_KEY, first.VAPID_PRIVATE_KEY);

  const restarted = { NODE_ENV: "development" };
  await loadDevelopmentPushKeys(restarted, file);
  assert.deepEqual(restarted, first);
});

test("configured keys take priority and production never loads development keys", async (t) => {
  const file = temporaryKeyFile(t);
  const production = { NODE_ENV: "production" };
  await loadDevelopmentPushKeys(production, file);
  assert.equal(fs.existsSync(file), false);
  await loadDevelopmentPushKeys({ NODE_ENV: "development" }, file);

  for (const env of [
    production,
    { NODE_ENV: "development", VAPID_PUBLIC_KEY: "configured", VAPID_PRIVATE_KEY: "configured" },
    { NODE_ENV: "development", VAPID_PRIVATE_KEY: "partial" },
  ]) {
    const original = { ...env };
    await loadDevelopmentPushKeys(env, file);
    assert.deepEqual(env, original);
  }
});
