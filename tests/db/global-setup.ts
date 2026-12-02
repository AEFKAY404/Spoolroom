import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Builds the migrated template database once per run unless an external database is provided.
export default function setup() {
  if (process.env.SPOOLROOM_TEST_DATABASE_URL) return;
  const script = fileURLToPath(new URL("../../scripts/test-db.sh", import.meta.url));
  execFileSync(script, ["start"], { stdio: "inherit" });
}
