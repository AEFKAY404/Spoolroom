import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: "Spoolroom — analyze G-code and slice STL in your browser" },
  description: "Analyze G-code or slice STL, right in your browser. Free, no account, and your files never leave your device.",
};

export default function Home() {
  // The workspace itself is mounted by the (public) layout, so it survives switching tools.
  return null;
}
