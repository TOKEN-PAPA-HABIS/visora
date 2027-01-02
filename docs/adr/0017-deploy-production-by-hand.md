# 0017. Deploy production by hand

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

ADR 0001 planned a GitHub Actions job that deploys every merge to `main` over SSH. Production went up on 2 January 2027, four days before the submission. From then on the judges may open it at any time, and after the submission only fixes are allowed. The VPS also holds other sites and the development checkout.

## Decision

The lead updates production by hand, with the commands in `docs/deploy.md`, after the change was tried on staging. The rest of ADR 0001 stays.

## Consequences

- No merge can break the judges' site by itself, and the repo needs no key to the server.
- Production can be behind `main`. The lead updates it before the video, before the submission and after each fix.
- Only the lead can deploy.

## Alternatives considered

- **The job of ADR 0001**: saves a few minutes per update, but needs an SSH key in a public repo's secrets and puts untried merges in front of the judges.
