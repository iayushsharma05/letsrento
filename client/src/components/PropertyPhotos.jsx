import { useRef, useState } from "react";
import "./PropertyPhotos.css";

const MAX_PHOTOS = 5;
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

const compressImage = async (file) => {
  const url = URL.createObjectURL(file);
  const bitmap = new Image();
  bitmap.src = url;
  try {
    await bitmap.decode();
    for (let maxDimension = 2560; maxDimension >= 640; maxDimension = Math.floor(maxDimension * 0.8)) {
      const scale = Math.min(1, maxDimension / Math.max(bitmap.naturalWidth, bitmap.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(bitmap.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image compression is not supported by this browser.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (let quality = 0.85; quality >= 0.45; quality -= 0.1) {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size < MAX_IMAGE_SIZE_BYTES) {
          const name = file.name.replace(/\.[^.]+$/, "") || "property-image";
          return new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
        }
      }
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  throw new Error(`${file.name} could not be compressed below 5 MB. Please choose a smaller image.`);
};

const PropertyPhotos = ({ files, previews, onChange, preparing, onPreparing }) => {
  const gallery = useRef(null);
  const camera = useRef(null);
  const [error, setError] = useState("");
  const remaining = MAX_PHOTOS - files.length;

  const selectPhotos = async (event) => {
    const selected = Array.from(event.target.files || []);
    // The form submits the prepared files. Reset the picker so a removed photo can be selected again.
    event.target.value = "";
    if (!selected.length || preparing) return;

    setError("");
    onPreparing(true);
    const additions = [];
    const issues = [];
    try {
      // Decode large camera photos one at a time to limit memory use on phones.
      for (const file of selected) {
        if (additions.length === remaining) {
          issues.push("You can add up to five photos. Remove one to add another.");
          break;
        }
        if (!file.size || !file.type.startsWith("image/")) {
          issues.push("Choose a valid image file.");
          continue;
        }
        try {
          const ready = ["image/jpeg", "image/png", "image/webp"].includes(file.type)
            && file.size < MAX_IMAGE_SIZE_BYTES;
          additions.push(ready ? file : await compressImage(file));
        } catch {
          issues.push("Couldn’t prepare a photo. Try a JPG, PNG or WebP image.");
        }
      }
      if (additions.length) onChange([...files, ...additions]);
      setError([...new Set(issues)].join(" "));
    } finally {
      onPreparing(false);
    }
  };

  const remove = (index) => {
    setError("");
    onChange(files.filter((_, position) => position !== index));
  };

  return (
    <section className="property-photos" aria-labelledby="property-photos-heading" aria-busy={preparing}>
      <div className="d-flex justify-content-between align-items-center gap-2">
        <h2 id="property-photos-heading">Property photos</h2>
        <span className="photo-count" role="status">{preparing ? "Preparing…" : `${files.length} / ${MAX_PHOTOS}`}</span>
      </div>
      <input ref={gallery} hidden type="file" accept="image/*" multiple onChange={selectPhotos} aria-label="Choose property photos" />
      <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={selectPhotos} aria-label="Take a property photo" />
      <div className="property-photo-actions">
        <button type="button" id="choose-property-photos" className="btn btn-outline-primary" disabled={!remaining || preparing} onClick={() => gallery.current.click()}>
          <i className="bi bi-images" aria-hidden="true" /> Add photos
        </button>
        <button type="button" className="btn btn-outline-primary" disabled={!remaining || preparing} onClick={() => camera.current.click()}>
          <i className="bi bi-camera" aria-hidden="true" /> Take photo
        </button>
      </div>
      {files.length > 0 && (
        <div className="property-photo-grid">
          {files.map((file, index) => (
            <div className="property-photo" key={`${file.name}-${index}`}>
              {previews[index] && <img src={previews[index]} alt={`Property photo ${index + 1}`} />}
              {index === 0 && <span>Cover</span>}
              <button type="button" aria-label={`Remove photo ${index + 1}`} disabled={preparing} onClick={() => remove(index)}>
                <i className="bi bi-x-lg" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
      <small>Add 1–5 photos. The first is your cover. Large photos are compressed automatically.</small>
      {error && <p className="field-error" role="alert">{error}</p>}
    </section>
  );
};

export default PropertyPhotos;
