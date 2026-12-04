import type { Metadata } from "next";

export const metadata: Metadata = { title: "Analyze G-code", description: "Inspect G-code toolpaths, layers, time and filament in your browser. Your files never leave your device." };

export default function Analyze() {
  // The workspace itself is mounted by the (public) layout, so it survives switching tools.
  return null;
}
