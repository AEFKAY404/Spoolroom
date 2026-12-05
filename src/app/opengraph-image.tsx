import { ImageResponse } from "next/og";

export const alt = "Spoolroom — from model to print, in your browser";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The social card: drawn at build time, no external fonts or images. */
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#0b0b0a", color: "#f3f2ee" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34, fontWeight: 600 }}>
          <div style={{ width: 22, height: 22, borderRadius: 11, background: "#ff6127" }} />Spoolroom
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 96, fontWeight: 700, letterSpacing: -4, lineHeight: 1 }}>From model to print.</div>
          <div style={{ marginTop: 28, fontSize: 36, color: "#a8a69f" }}>Prepare, slice and inspect 3D prints in your browser.</div>
        </div>
        <div style={{ display: "flex", gap: 36, fontSize: 26, color: "#a8a69f" }}>
          <span>No installation</span><span>No account</span><span>Free and open source</span>
        </div>
      </div>
    ),
    size,
  );
}
