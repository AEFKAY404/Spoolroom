import { redirect } from "next/navigation";

/** Old path — files are analysed locally now, not uploaded. */
export default function UploadRedirect() {
  redirect("/register");
}
