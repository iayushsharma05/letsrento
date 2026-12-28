const { Readable } = require("node:stream");
const { v2: cloudinary } = require("cloudinary");

const config = {
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_Key || process.env.CLOUDINARY_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET || process.env.CLOUDINARY_SECRET,
};

cloudinary.config(config);

const configured = () => Object.values(config).every(Boolean);

const uploadEncrypted = (messageId, index, encryptedData) => new Promise((resolve, reject) => {
  const stream = cloudinary.uploader.upload_stream({
    resource_type: "raw",
    type: "authenticated",
    public_id: `letsrento/chat/${messageId}_${index}.bin`,
    overwrite: false,
  }, (error, result) => {
    if (error) return reject(error);
    if (!result?.public_id) return reject(new Error("Cloudinary did not return an image identifier."));
    return resolve(result.public_id);
  });
  Readable.from([encryptedData]).pipe(stream);
});

const downloadEncrypted = async (publicId) => {
  const url = cloudinary.url(publicId, {
    resource_type: "raw",
    type: "authenticated",
    secure: true,
    sign_url: true,
  });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cloudinary image request failed (${response.status}).`);
  const image = Buffer.from(await response.arrayBuffer());
  if (!image.length || image.length > 3 * 1024 * 1024 + 28) {
    throw new Error("Cloudinary returned an invalid chat image size.");
  }
  return image;
};

const deleteEncrypted = (publicId) => new Promise((resolve, reject) => {
  cloudinary.uploader.destroy(publicId, {
    resource_type: "raw",
    type: "authenticated",
    invalidate: true,
  }, (error, result) => error ? reject(error) : resolve(result));
});

module.exports = { configured, uploadEncrypted, downloadEncrypted, deleteEncrypted };
