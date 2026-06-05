// busbar-actions/org-auth — node20 entrypoint (main step).
//
// Dependency-free: uses ONLY Node 20 built-ins (no npm deps, no @actions/*),
// so there is no node_modules/ to vendor and no dist/ build step. The action is
// the source file itself.
//
// Responsibilities:
//   1. Acquire the prebuilt `sf-auth` binary the same way busbar-actions/setup
//      does — by shelling out to the `gh` CLI (always present on GitHub-hosted
//      runners) to download the published Linux x86_64 asset.
//   2. Run the binary in its default (mint) mode. The binary itself fetches the
//      runner OIDC token, performs the RFC 8693 exchange against the org's Busbar
//      package, and writes a masked SF_ACCESS_TOKEN + SF_INSTANCE_URL to
//      GITHUB_ENV plus the `instance-url` / `alias` outputs to GITHUB_OUTPUT.
//   3. Persist the resolved binary path to GITHUB_STATE so the companion
//      post.js hook can re-run the same binary in revoke mode at job end.
//
// Inputs arrive as process.env.INPUT_* — GitHub uppercases the `with:` keys and
// replaces hyphens with underscores for a node action (e.g. target-instance ->
// INPUT_TARGET_INSTANCE).

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// GitHub-hosted runners are linux/amd64 — the only target published to
// actions-dist. Fail loudly anywhere else rather than 404 on download.
const ASSET = 'sf-auth-x86_64-unknown-linux-gnu';

function input(name, fallback = '') {
  const v = process.env[`INPUT_${name}`];
  return v === undefined || v === null ? fallback : v;
}

function main() {
  const runnerOs = process.env.RUNNER_OS || '';
  const runnerArch = process.env.RUNNER_ARCH || '';
  if (!(runnerOs === 'Linux' && runnerArch === 'X64')) {
    console.error(
      `::error::busbar binaries are published for Linux x86_64 only (runner is ${runnerOs}-${runnerArch}).`
    );
    process.exit(1);
  }

  const version = input('VERSION', 'latest');
  const binaryRepo = input('BINARY_REPO', 'busbar-actions/actions-dist');

  const binDir = path.join(process.env.RUNNER_TEMP || process.cwd(), 'busbar-bin');
  fs.mkdirSync(binDir, { recursive: true });
  const binPath = path.join(binDir, 'sf-auth');

  // `gh` authenticates via GH_TOKEN, which the action passes through from
  // github.token. Resolve "latest" the same way setup does: omit the tag so gh
  // picks the latest non-prerelease release for the repo.
  const ghEnv = { ...process.env };
  if (process.env.GH_TOKEN === undefined && process.env.GITHUB_TOKEN) {
    ghEnv.GH_TOKEN = process.env.GITHUB_TOKEN;
  }

  const downloadArgs = ['release', 'download'];
  if (version && version !== 'latest') {
    downloadArgs.push(version);
  }
  downloadArgs.push(
    '--repo', binaryRepo,
    '--pattern', ASSET,
    '--output', binPath,
    '--clobber'
  );

  console.error(
    `Downloading ${ASSET} (${version}) from ${binaryRepo} -> ${binPath}`
  );
  execFileSync('gh', downloadArgs, { env: ghEnv, stdio: 'inherit' });
  fs.chmodSync(binPath, 0o755);

  // Hand the binary path to the post step so it can revoke with the same binary.
  if (process.env.GITHUB_STATE) {
    fs.appendFileSync(process.env.GITHUB_STATE, `binPath=${binPath}\n`);
  }

  // Mint the session. The binary reads INPUT_* from the env, fetches the runner
  // OIDC token (the runner OIDC endpoint vars are inherited from process.env),
  // exchanges it against the org's Busbar package, and writes SF_ACCESS_TOKEN /
  // SF_INSTANCE_URL to GITHUB_ENV and the outputs to GITHUB_OUTPUT itself.
  const mintEnv = {
    ...process.env,
    INPUT_TARGET_INSTANCE: input('TARGET_INSTANCE'),
    INPUT_ECA_CLIENT_ID: input('ECA_CLIENT_ID'),
    INPUT_TOKEN_HANDLER: input('TOKEN_HANDLER'),
    INPUT_OIDC_AUDIENCE: input('OIDC_AUDIENCE'),
    INPUT_ALIAS: input('ALIAS'),
    INPUT_SET_DEFAULT: input('SET_DEFAULT'),
  };

  execFileSync(binPath, [], { env: mintEnv, stdio: 'inherit' });
}

try {
  main();
} catch (err) {
  // execFileSync throws on a non-zero child exit; propagate that code so the
  // step fails. status is the child exit code for spawn failures/non-zero exits.
  if (typeof err.status === 'number') {
    process.exit(err.status);
  }
  console.error(`::error::org-auth failed: ${err && err.message ? err.message : err}`);
  process.exit(1);
}
