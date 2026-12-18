#!/usr/bin/env node
/**
 * `npm run otp [email]` — print the 6-digit sign-in code for an email, without an inbox.
 *
 * Sign-in is an email OTP, and getting that code is the single most repeated chore in
 * development. Neither environment hands it over on its own:
 *
 *   · LOCAL  — the stack has no outbound mail at all. Every message is swallowed by the
 *     Mailpit catcher on :54324 and never reaches a real address, which is exactly why "I
 *     entered my email and nothing arrived" is the expected behaviour, not a bug. This reads
 *     the newest captured message and prints the code out of it.
 *   · HOSTED — the free tier's default email provider refuses custom templates, so its mail
 *     carries a magic *link* and no typed code (see supabase/config.toml → [remotes.production]).
 *     This asks the Auth admin API to generate the code instead, which also creates the account
 *     if it doesn't exist yet, and sends no email whatsoever.
 *
 * Which path it takes is decided by EXPO_PUBLIC_SUPABASE_URL in .env — the same value the app
 * is pointed at — so it can't print a code for an environment you aren't testing.
 *
 * There is deliberately no fixed/test OTP: this GoTrue build has no email equivalent of
 * `[auth.sms.test_otp]` (verified against the container env), so a fixed code is not available
 * to configure even if it were a good idea on a project that will hold real accounts.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const MAILPIT = 'http://127.0.0.1:54324';

function env() {
  const out = {};
  for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line); // commented lines are skipped: the
    if (m) out[m[1]] = m[2].trim();                      // hosted pair lives commented in .env
  }
  return out;
}

const digits = (text) => text.match(/\b(\d{6})\b/)?.[1] ?? null;

async function local(email) {
  const list = await fetch(`${MAILPIT}/api/v1/messages?limit=25`).then((r) => r.json());
  const hit = (list.messages ?? []).find(
    (m) => !email || m.To?.some((t) => t.Address?.toLowerCase() === email.toLowerCase()),
  );
  if (!hit) {
    console.error(
      email
        ? `no captured email for ${email}. ask for a code in the app first, then re-run.`
        : 'the local mailbox is empty. ask for a code in the app first, then re-run.',
    );
    console.error(`inbox: ${MAILPIT}`);
    process.exit(1);
  }
  const msg = await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`).then((r) => r.json());
  const code = digits(`${msg.Text ?? ''} ${(msg.HTML ?? '').replace(/<[^>]+>/g, ' ')}`);
  if (!code) {
    console.error(`found "${hit.Subject}" but no 6-digit code in it. inbox: ${MAILPIT}`);
    process.exit(1);
  }
  const to = hit.To?.[0]?.Address ?? '(unknown)';
  console.log(`\n  local · ${to}\n  code   ${code}\n\n  (sent ${hit.Created}; single use, expires in an hour)\n`);
}

async function hosted(url, email) {
  if (!email) {
    console.error('hosted needs the email: npm run otp -- you@example.com');
    process.exit(1);
  }
  const ref = new URL(url).hostname.split('.')[0];
  // The service key is read from the logged-in CLI rather than stored anywhere in the repo, and
  // never printed. `supabase login` must have happened once.
  const keys = JSON.parse(
    execFileSync('npx', ['supabase', 'projects', 'api-keys', '--project-ref', ref, '-o', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  );
  const items = Array.isArray(keys) ? keys : (keys.keys ?? keys.api_keys ?? []);
  const secret = items.find((k) => k.name === 'service_role')?.api_key;
  if (!secret) {
    console.error(`no service_role key for ${ref}. run: npx supabase login`);
    process.exit(1);
  }
  const res = await fetch(`${url}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email }),
  });
  const body = await res.json();
  if (!body.email_otp) {
    console.error(`generate_link failed (${res.status}): ${JSON.stringify(body).slice(0, 300)}`);
    process.exit(1);
  }
  const user = body.user ?? body;
  console.log(
    `\n  hosted · ${ref} · ${email}\n  code     ${body.email_otp}\n  user id  ${user.id}\n\n` +
      '  (no email was sent; single use, expires in an hour)\n',
  );
}

const email = process.argv[2];
const url = env().EXPO_PUBLIC_SUPABASE_URL;
if (!url) {
  console.error('EXPO_PUBLIC_SUPABASE_URL is not set in .env');
  process.exit(1);
}
const isLocal = /^(https?:\/\/)?(127\.0\.0\.1|localhost|0\.0\.0\.0)/.test(url);
await (isLocal ? local(email) : hosted(url.replace(/\/$/, ''), email));
