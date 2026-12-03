import type { Metadata } from "next";
import { PublicStudio } from "@/components/public/public-studio";

export const metadata: Metadata = { title: "Analyze G-code", description: "Inspect G-code toolpaths, layers, time and filament in your browser. Your files never leave your device." };

export default function Analyze() {
  return <PublicStudio tool="analyze" />;
}
