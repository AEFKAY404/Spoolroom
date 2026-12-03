import type { Metadata } from "next";
import { PublicStudio } from "@/components/public/public-studio";

export const metadata: Metadata = { title: "Slice STL", description: "Prepare and slice STL models in your browser and download the G-code. Your files never leave your device." };

export default function Slice() {
  return <PublicStudio tool="slice" />;
}
