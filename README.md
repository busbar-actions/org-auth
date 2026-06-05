> [!WARNING]
> **`busbar-actions` is under heavy active development — expect breaking changes.**
> These repositories are public, but **not ready for use yet** — please don't depend on them.
> A pilot is starting soon: **[star and watch the busbar-actions organization](https://github.com/busbar-actions)** for the launch of Discussions and the pilot announcement.

# busbar-actions/org-auth

Authenticate to a **Salesforce org with Busbar installed and trust established**
using only a **GitHub OIDC token** — no `SF_AUTH_URL`, refresh token, JWT key, or
stored credential. This is the Rust port of the tested `busbar org auth github`
sf plugin.

It is **the OIDC entrypoint** for the busbar-actions suite: run it once at the top
of a job, and every subsequent busbar action step in that job picks up the
resulting short-lived Salesforce session.

This is a **thin composite action**: it installs the `sf-auth` binary and runs
it; the Rust binary owns the whole flow.

**Cleanup:** a composite action cannot run an automatic `post:` step (GitHub only
allows `post:` for JavaScript/Docker actions), so `org-auth` does **not**
auto-revoke. That's fine by design — the busbar action **binaries never use this
handoff path**: each self-mints **and** revokes its own token in-process
(`busbar-auth` `dispose`), so their cleanup is automatic with zero handoff. Use
`org-auth` only for **ad-hoc shell steps** that need a session/alias; the token is
short-lived, masked, and on an ephemeral runner. To revoke it explicitly at job
end, add a final `if: always()` shell step that runs `sf-auth` with
`INPUT_MODE=revoke` (see the example below).

## Prefer each action's built-in in-process OIDC (no token handoff)

> **For the busbar action binaries, `org-auth` is no longer the recommended way to
> authenticate.** The preferred pattern is each action's **built-in, in-process
> OIDC** — there is **no separate `org-auth` step and no Salesforce token is ever
> handed between steps.**

Every first-party busbar action binary (e.g. `sf-schema`, `sf-metadata-retrieve`)
mints its **own** short-lived Salesforce token **in-process** from the runner's
GitHub OIDC id-token, holds it only in zeroizing memory (`busbar-auth`'s
`CredentialContext`), uses it, and **revokes + zeroizes** it
(`SalesforceSession::dispose`) before it exits. The token is **never** written to
`GITHUB_ENV`, never passed as an action input/output, and never persisted.

To use that path, the caller simply:

1. grants `permissions: id-token: write` on the job, and
2. passes the Busbar-equipped org instance URL as the action's `target-instance`
   input (do **not** pass any `sf-access-token`).

The binary's auth core (`busbar_auth::session_from_env`) detects that no
`SF_ACCESS_TOKEN` is present, sees `SF_INSTANCE_URL` (from `target-instance`), and
performs the OIDC exchange itself:

```yaml
jobs:
  schema:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write              # REQUIRED — exposes the runner OIDC endpoint
    steps:
      - uses: actions/checkout@v5
      # NO org-auth step, NO token handoff — the binary self-mints in-process.
      - uses: busbar-actions/sf-schema@main
        with:
          target-instance: ${{ vars.SF_INSTANCE_URL }}   # Busbar-equipped org URL only
          # no sf-access-token: its absence is what triggers the in-process OIDC mint
          objects: 'Account,Contact'
```

### When you still want `org-auth` (legacy / convenience)

`org-auth`'s `GITHUB_ENV` handoff is a **legacy / convenience path**, retained
mainly to **register an `sf` CLI alias** so ad-hoc shell steps (and tools that
shell out to the managed Salesforce CLI) can talk to the org without their own
OIDC support. Reach for it only when:

- a step **shells out to the `sf` CLI** and needs a logged-in alias
  (`org-auth` with an `alias:` input), or
- an action binary does **not yet** implement the in-process OIDC path and must
  receive a session some other way.

For any binary that *does* support in-process OIDC (the default for first-party
busbar actions), **prefer the no-handoff pattern above** — it keeps the token out
of `GITHUB_ENV` and inside the one process that mints, uses, and revokes it.

## What the binary does

The `sf-auth` binary owns the whole flow:

1. Resolves the OIDC subject token — fetches it from the runner's OIDC endpoint
   (or takes a pre-obtained `--id-token` outside GitHub Actions).
2. Preflights the token's claims (issuer, repository, workflow ref/sha, audience)
   so a bad trust setup fails fast with an actionable message.
3. Performs an RFC 8693 token exchange against the Busbar package installed in the
   target org (`client_id` + `token_handler`, no client secret, no certificate).
4. Makes the resulting session available to the rest of the job:
   - writes a **masked** `SF_ACCESS_TOKEN` + `SF_INSTANCE_URL` to `GITHUB_ENV`, and
   - optionally registers it as a local `sf` alias (`sf org login access-token`)
     for steps that shell out to the managed Salesforce CLI.

If no trust rule matches, Busbar in the org enqueues an approval request and this
action **fails the run** — approve the request in the org (`sf busbar trust
request approve`) and re-run. Failing loudly on a first run from a new
repo/workflow is intentional.

## Prerequisites

- The calling job grants `permissions: id-token: write` (this exposes the runner
  OIDC endpoint).
- The target org has the Busbar managed package installed **and an active trust
  rule** for this repository/workflow.

## Usage

```yaml
permissions:
  id-token: write          # REQUIRED — without it there is no OIDC endpoint
steps:
  - uses: busbar-actions/org-auth@main
    with:
      target-instance: https://my-domain.my.salesforce.com
      # optional:
      # eca-client-id: ${{ vars.BUSBAR_ECA_CLIENT_ID }}   # else baked default / $ECA_CLIENT_ID
      # token-handler: BBGitHubTokenExchangeHandler
      # oidc-audience: <defaults to target-instance>
      # alias: my-org                                      # also register a local `sf` alias
      # set-default: 'true'

  # subsequent steps in the SAME job now see SF_ACCESS_TOKEN + SF_INSTANCE_URL
  - uses: busbar-actions/sf-schema@main
    with:
      ...
```

## Inputs

| Name              | Required | Default                       | Description |
|-------------------|----------|-------------------------------|-------------|
| `target-instance` | yes      | —                             | Instance URL of the Busbar-equipped org (e.g. `https://my.my.salesforce.com`). |
| `eca-client-id`   | no       | `''` (baked PBO default)      | Consumer key of the `BusbarGitHubEca` in the Busbar-equipped org (non-secret). Falls back to `$ECA_CLIENT_ID` / `$BUSBAR_ECA_CLIENT_ID`, then a baked default. |
| `token-handler`   | no       | `BBGitHubTokenExchangeHandler`| OAuth token-exchange handler developer name. |
| `oidc-audience`   | no       | `''` (→ `target-instance`)    | Audience to request the OIDC token for. Defaults to `target-instance`, binding the token to this org so a leaked token is unusable elsewhere. |
| `alias`           | no       | `''`                          | Optionally register the resulting session as this local `sf` alias for steps that shell out to the managed Salesforce CLI. |
| `set-default`     | no       | `'true'`                      | Set the registered alias as the default `sf` target-org. |
| `version`         | no       | `latest`                      | `sf-auth` release tag to download. `latest` resolves the most recent release. |
| `binary-repo`     | no       | `busbar-actions/actions-dist` | GitHub repo that publishes the `sf-auth` binary releases. |

## Outputs

| Name           | Description |
|----------------|-------------|
| `instance-url` | The Salesforce instance URL the session is valid for. |
| `alias`        | The registered `sf` alias (empty if none). |

The raw access token is **never** emitted as an output — only handed to later
steps via the masked `SF_ACCESS_TOKEN` env var.

## Auth / permissions model

- Zero stored credentials. Trust is the OIDC signature plus Busbar's server-side,
  CMDT-scoped policy in the org. No `SF_AUTH_URL`, refresh token, JWT key, or
  client secret is involved.
- The job MUST set `permissions: id-token: write`; scope it to the narrowest job
  that needs it.
- `oidc-audience` defaults to `target-instance`, so a leaked OIDC token can't be
  replayed against a different org.
- The minted `SF_ACCESS_TOKEN` is masked in logs and written to `GITHUB_ENV` so
  it stays job-local (it is not a workflow output and does not cross to other
  jobs).

### Token lifecycle / cleanup

`org-auth` is a **composite action**, and composite actions cannot run an
automatic `post:` cleanup (GitHub only allows `post:` for JavaScript/Docker
actions). So `org-auth` mints + hands off the session but does **not** itself
revoke it. The minted token is short-lived, masked, written only to `GITHUB_ENV`
(job-local, never a workflow output), and the runner is ephemeral.

The busbar action **binaries never use this handoff** — they self-mint **and**
revoke in-process (`busbar-auth` `dispose`), so for them cleanup is automatic with
zero handoff. Use `org-auth` only for **ad-hoc shell steps**, and revoke the
handed-off session yourself at job end with a final `if: always()` shell step that
runs the same `sf-auth` binary in **revoke mode**:

```yaml
      - name: Revoke the org-auth session at job end
        if: always()
        shell: bash
        env:
          INPUT_MODE: revoke
        run: sf-auth   # sf-auth is on PATH from org-auth's setup step
```

## Observability

`sf-auth` routes its outputs, job summary, and notice annotation through the
shared `github-actions-ux` reporter, and masks the token via `mask_value`. The
job summary records the instance, audience, handler, and alias. On failure it
exits non-zero with an annotated `::error::` message (via `github_actions_ux::fail`).
Progress lines (preflight passed, exchange succeeded, alias registered) are
written to stderr. The underlying `busbar-auth` crate uses `tracing` for
diagnostics (e.g. best-effort revoke warnings).
