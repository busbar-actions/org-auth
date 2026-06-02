# busbar-actions/org-auth

Authenticate to a **Busbar-broker-equipped** Salesforce org using only a **GitHub
OIDC token** — no `SF_AUTH_URL`, refresh token, JWT key, or stored credential.
This is the Rust port of the tested `busbar org auth github` sf plugin.

It performs an RFC 8693 token exchange against the broker installed in the target
org, preflights the OIDC claims (issuer, repository, workflow ref/sha, audience),
and makes the resulting short-lived session available to the rest of the job.

## Prerequisites

- The calling job grants `permissions: id-token: write`.
- The target org has the Busbar broker managed package installed **and an active
  trust rule** for this repository/workflow.

## Usage

```yaml
permissions:
  id-token: write
steps:
  - uses: busbar-actions/org-auth@main
    with:
      target-instance: https://my-domain.my.salesforce.com
      eca-client-id: ${{ vars.BUSBAR_ECA_CLIENT_ID }}
      # optional:
      # token-handler: BBGitHubTokenExchangeHandler
      # oidc-audience: <defaults to target-instance>
      # alias: my-org          # also register a local `sf` alias
      # set-default: 'true'
```

It writes a **masked** `SF_ACCESS_TOKEN` + `SF_INSTANCE_URL` to `GITHUB_ENV` so
subsequent busbar action steps in the same job pick up the session, and
optionally registers an `sf` alias for steps that shell out to the managed
Salesforce CLI.

**Outputs:** `instance-url`, `alias`.
