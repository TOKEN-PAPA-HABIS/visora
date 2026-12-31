# 0015. A paid image model for the demo, with the free one as its fallback

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

ADR 0004 put image generation behind one interface and started with FLUX.2 Klein 4B, which is free within a daily allowance. A trial of six designs with three models (`docs/product-brief.md` 5.7) showed that Klein often misses the brand's colours and sometimes draws what the prompt forbids. The owner prepaid a small Cloudflare credit for a better model. A paid model adds a new way to fail: the credit can run out in the middle of a demo.

## Decision

- Staging and production use `flux-3.1-image` in mode Fast, through the Cloudflare account and token we already have. It stays inside the `cloudflare` adapter, although its request and answer differ from those of FLUX.2.
- A paid model always comes with a fallback, `flux-2-klein-4b`, that makes the picture for every problem of the paid one: no credit, a rate limit, an outage, a refusal. The log says so. The next picture asks the paid model again.
- The default of `IMAGE_MODEL` stays the free model, so nobody pays without choosing to.

## Consequences

- An empty credit balance lowers the quality of the pictures. A run pauses only when the free daily allowance is used up too.
- Without automatic top-up, the prepaid credit is a hard limit on the cost.
- One **Campaign** can hold pictures of both models. `background_cache.model` tells which one made a picture.
- A wrong name in `IMAGE_MODEL` shows only as a warning in the worker's log, because the fallback hides it.

## Alternatives considered

- **Nano Banana 3**: the richest pictures, but two to four times slower and twice the price.
- **Pausing the run when the credit is empty**, as for Anthropic: the seller would wait for something only the owner can fix.
- **Staying with Klein 4B only**: free, but visibly weaker for bright brands.
