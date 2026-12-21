import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPushKey } from "../src/services/pushKey.js";

const serverKey = Buffer.from([4, ...Array(64).fill(255)]);
const fallbackKey = Buffer.from([4, ...Array(64).fill(251)]);
const legacy = fallbackKey.toString("base64url");
const failedRequest = (status) => ({
  get: async () => { throw Object.assign(new Error("Request failed"), { response: { status } }); },
});

test("the authenticated push-key route takes priority over build settings", async () => {
  const api = { get: async (path) => {
    assert.equal(path, "/notifications/push-key");
    return { data: { publicKey: serverKey.toString("base64url") } };
  } };
  assert.deepEqual(Buffer.from(await loadPushKey(api, legacy)), serverKey);
});

test("a missing key route can use the older deployment's configured public key", async () => {
  assert.deepEqual(Buffer.from(await loadPushKey(failedRequest(404), legacy)), fallbackKey);
  await assert.rejects(loadPushKey(failedRequest(404), undefined), /server update/);
});

test("do not override authentication, configuration or network failures", async () => {
  for (const status of [401, 403, 503]) {
    await assert.rejects(loadPushKey(failedRequest(status), legacy), { response: { status } });
  }
  await assert.rejects(loadPushKey({ get: async () => { throw new Error("Offline"); } }, legacy), /Offline/);
});

test("a misrouted page or malformed key cannot replace a subscription", async () => {
  for (const data of ["<html></html>", { publicKey: "invalid" }, { publicKey: Buffer.alloc(65).toString("base64url") }]) {
    await assert.rejects(loadPushKey({ get: async () => ({ data }) }, legacy), /valid public key/);
  }
});
