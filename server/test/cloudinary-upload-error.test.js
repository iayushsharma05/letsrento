const { test } = require("node:test");
const assert = require("node:assert/strict");
const cloudinaryUploadError = require("../utils/cloudinaryUploadError");

test("Cloudinary stale signatures explain that the backend system clock needs syncing", () => {
  const result = cloudinaryUploadError({
    message: "Stale request - reported time is more than 1 hour ago.",
  });
  assert.equal(result.status, 503);
  assert.match(result.message, /server clock is out of sync/);
  assert.match(result.message, /internet time/);
});

test("ordinary property photo upload validation keeps actionable errors", () => {
  assert.deepEqual(cloudinaryUploadError({ code: "LIMIT_FILE_SIZE" }), {
    status: 400,
    message: "Each photo must be under 5 MB.",
  });
});
