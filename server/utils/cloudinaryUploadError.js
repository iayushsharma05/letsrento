function cloudinaryUploadError(error) {
  const message = String(error?.message || "");
  if (/stale request|reported time.*more than.*hour|timestamp.{0,30}(?:stale|old)/i.test(message)) {
    return {
      status: 503,
      message: "Cloudinary rejected the photo upload because the server clock is out of sync. Sync the computer running the backend with internet time, restart the backend, and retry. Your property was not published.",
    };
  }
  if (error?.code === "LIMIT_FILE_SIZE") {
    return { status: 400, message: "Each photo must be under 5 MB." };
  }
  if (error?.code === "LIMIT_UNEXPECTED_FILE") {
    return { status: 400, message: "Choose up to five property photos." };
  }
  return { status: 400, message: message || "Could not upload your photos. Please try again." };
}

module.exports = cloudinaryUploadError;
