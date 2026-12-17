// Writes the production Supabase config from the local one: same schema and auth rules, production addresses.
// Usage: node supabase/production/make-config.mjs <worker-url>  (writes .agents/runs/prod-supabase/supabase/config.jsonc)
import fs from "node:fs";
import path from "node:path";

const worker = (process.argv[2] ?? "").replace(/\/$/, "");
if (!/^https:\/\//.test(worker)) throw new Error("usage: make-config.mjs https://<worker-host>");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..", "..");
let s = fs.readFileSync(path.join(root, "supabase", "config.jsonc"), "utf8");

const swap = (from, to) => {
  if (!s.includes(from)) throw new Error(`not found: ${from}`);
  s = s.replace(from, to);
};
swap('"site_url": "http://127.0.0.1:3000"', `"site_url": "${worker}"`);
swap('"additional_redirect_urls": ["https://127.0.0.1:3000"]', '"additional_redirect_urls": []');
swap('"uri": "http://host.docker.internal:8799/v1/hooks/send-sms"', `"uri": "${worker}/v1/hooks/send-sms"`);
// The local fake Twilio block is only there so the local CLI allows phone sign-in; production uses the hook.
swap('"twilio": {\n        "enabled": true,', '"twilio": {\n        "enabled": false,');
// Enable Google OAuth (ID token + web flow) in production from supabase/.env.production.
swap(
  '"google": {\n        "enabled": false,\n        "client_id": "",',
  '"google": {\n        "enabled": true,\n        "client_id": "env(GOOGLE_WEB_CLIENT_ID)",',
);
// The dashboard signs in with email and password. Sign-up is open, so an email counts only after its owner confirms it.
swap(
  '// If enabled, users need to confirm their email address before signing in.\n      "enable_confirmations": false',
  '// If enabled, users need to confirm their email address before signing in.\n      "enable_confirmations": true',
);
swap('"minimum_password_length": 6', '"minimum_password_length": 12');
// One OTP a minute per number, not the local 1s.
s = s.replace(/"max_frequency": "1s"/g, '"max_frequency": "1m0s"');

const out = path.join(root, ".agents", "runs", "prod-supabase", "supabase");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "config.jsonc"), s);
console.log(path.join(out, "config.jsonc"));
