import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Studio — free online 3D slicer and G-code viewer",
  description: "Prepare and slice 3D models (STL, OBJ, 3MF), or open G-code to inspect every layer — in your browser. Nothing is uploaded and no account is needed.",
  alternates: { canonical: "/slice" },
};

export default function Studio() {
  // The editor itself is mounted by the (public) layout.
  return null;
}
