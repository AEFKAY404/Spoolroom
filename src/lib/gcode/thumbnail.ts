import type { Thumbnail } from "./types";

/** Re-encodes the slicer's preview to a ≤ 128 px WebP/PNG under 20 KB (pixels only, never SVG). */
export async function compactThumbnail(t: Thumbnail): Promise<{ mime: string; base64: string } | null> {
  if (t.format === "qoi" || typeof OffscreenCanvas === "undefined") return null;
  const bin = Uint8Array.from(atob(t.base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bin], { type: t.format === "jpg" ? "image/jpeg" : "image/png" }));
  for (const size of [128, 96, 64]) {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    for (const type of ["image/webp", "image/png"]) {
      const blob = await canvas.convertToBlob({ type, quality: 0.8 });
      if (blob.type === type && blob.size <= 20_000) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = "";
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { mime: type, base64: btoa(s) };
      }
    }
  }
  return null;
}
