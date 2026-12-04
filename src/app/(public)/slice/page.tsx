import type { Metadata } from "next";

export const metadata: Metadata = { title: "Slice STL", description: "Prepare and slice STL models in your browser and download the G-code. Your files never leave your device." };

export default function Slice() {
  // The workspace itself is mounted by the (public) layout, so it survives switching tools.
  return null;
}
