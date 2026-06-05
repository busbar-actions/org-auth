// busbar-actions/org-auth — node20 post hook (runs at job end, post-if: always()).
//
// Dependency-free: ONLY Node 20 built-ins.
//
// Automatically revokes + zeroizes the short-lived Salesforce session that
// main.js minted, so callers no longer need the separate org-auth-cleanup step.
// The SAME sf-auth binary that minted the session revokes it (INPUT_MODE=revoke):
// it reads SF_ACCESS_TOKEN / SF_INSTANCE_URL from the job env (main.js wrote
// them to GITHUB_ENV) and POSTs to /services/oauth2/revoke, then zeroizes.
//
// This is strictly best-effort cleanup: it must NEVER fail the job. A missing
// session or binary is a clean no-op; any revoke error is swallowed (the session
// is short-lived and expires on its own). We always exit 0.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

function input(name, fallback = '') {
  const v = process.env[`INPUT_${name}`];
  return v === undefined || v === null ? fallback : v;
}

try {
  // main.js saved the binary path via GITHUB_STATE; GitHub re-exposes saved
  // state to the post step as process.env.STATE_<name>.
  const binPath = process.env.STATE_binPath;

  if (!binPath) {
    console.error('org-auth: no saved sf-auth binary path; nothing to revoke.');
  } else if (!process.env.SF_ACCESS_TOKEN) {
    console.error('org-auth: no SF_ACCESS_TOKEN in env; no session to revoke.');
  } else if (!fs.existsSync(binPath)) {
    console.error(`org-auth: sf-auth binary not found at ${binPath}; skipping revoke.`);
  } else {
    console.error('org-auth: revoking the minted Salesforce session.');
    execFileSync(binPath, [], {
      env: {
        ...process.env,
        INPUT_MODE: 'revoke',
        INPUT_ALIAS: input('ALIAS'),
        // SF_ACCESS_TOKEN / SF_INSTANCE_URL are already in process.env (written
        // to GITHUB_ENV by main.js); the binary reads them directly.
      },
      stdio: 'inherit',
    });
  }
} catch (err) {
  // Never fail the job on cleanup. Surface a warning and move on.
  console.error(
    `::warning::org-auth post-revoke was best-effort and did not complete cleanly: ${
      err && err.message ? err.message : err
    }`
  );
}

process.exit(0);
