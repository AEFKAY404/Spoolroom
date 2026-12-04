import type { Metadata } from "next";

export const metadata: Metadata = { title: "Studio", description: "Prepare and slice 3D models, or open G-code to inspect every layer — in your browser. Nothing is uploaded and no account is needed." };

export default function Studio() {
  // The editor itself is mounted by the (public) layout.
  return null;
}
