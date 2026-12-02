import { redirect } from "next/navigation";

/** Legacy /join/<token> links: forward to the fragment form so the token stops appearing in URLs. */
export default async function LegacyJoin({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  redirect(`/join#${encodeURIComponent(token)}`);
}
