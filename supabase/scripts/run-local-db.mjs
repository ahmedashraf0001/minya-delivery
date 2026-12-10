import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUPABASE_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(SUPABASE_DIR, "..");
const ENV_LOCAL_PATH = path.join(SUPABASE_DIR, ".env.local");

function parseEnvValue(content, key) {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    if (line.slice(0, eq).trim() === key) {
      const value = line.slice(eq + 1).trim();
      if (value) return value;
    }
  }
  return null;
}

function ensureLocalSendSmsHookSecret() {
  if (process.env.SEND_SMS_HOOK_SECRET?.trim()) {
    return process.env.SEND_SMS_HOOK_SECRET.trim();
  }

  let existingContent = "";
  if (existsSync(ENV_LOCAL_PATH)) {
    existingContent = readFileSync(ENV_LOCAL_PATH, "utf8");
    const existing = parseEnvValue(existingContent, "SEND_SMS_HOOK_SECRET");
    if (existing) {
      return existing;
    }
  }

  const secret = `v1,whsec_${randomBytes(32).toString("base64")}`;
  const prefix =
    existingContent.length > 0 && !existingContent.endsWith("\n")
      ? `${existingContent}\n`
      : existingContent;
  writeFileSync(
    ENV_LOCAL_PATH,
    `${prefix}SEND_SMS_HOOK_SECRET=${secret}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  return secret;
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Usage: node supabase/scripts/run-local-db.mjs <supabase args...>");
  process.exit(1);
}

const secret = ensureLocalSendSmsHookSecret();
const env = {
  ...process.env,
  SEND_SMS_HOOK_SECRET: secret,
};

const result = spawnSync(
  process.platform === "win32" ? "cmd.exe" : "npx",
  process.platform === "win32" ? ["/c", "npx", "supabase", ...args] : ["supabase", ...args],
  {
    cwd: REPO_ROOT,
    env,
    stdio: "inherit",
  },
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
