import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Private avatars: the caller's own session must be allowed to read the profile
 * (RLS: shares a household) and the object (storage policy). The signed URL lives
 * five minutes; the browser may cache the redirect privately for four.
 */
export async function GET(_: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const supabase = await supabaseServer();
  const { data: profile } = await supabase.from("profiles").select("avatar_path").eq("id", userId).maybeSingle();
  if (!profile?.avatar_path) return new NextResponse(null, { status: 404 });
  const { data } = await supabase.storage.from("avatars").createSignedUrl(profile.avatar_path, 300);
  if (!data) return new NextResponse(null, { status: 404 });
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "private, max-age=240" } });
}
