# Data model

The domain schema: what each table holds and how tables relate. Terms follow `GLOSSARY.md`; product rules behind the columns live in `docs/product-brief.md` (8.2). The files in `packages/db/src/schema/` (`brand.ts`, `campaign.ts`, `agent.ts`, `output.ts`) are the source of truth for columns, nullability and indexes; this page explains the shape and the rules behind it.

## Conventions

- **IDs**: domain tables use `uuid` primary keys with the default `uuidv7()` (built into Postgres 18), so ids sort by creation time and URLs are not guessable. Better Auth tables keep their `text` ids, so foreign keys to `user` are `text`.
- **Names**: `snake_case` in SQL, `camelCase` in TypeScript (`docs/database.md`). Table names are singular and match glossary terms (`scheduled_post`, not `schedule`).
- **Money**: prices are whole rupiah in an `integer` column (`price_idr`). There is no currency column in the MVP.
- **Enums**: Postgres enums for closed sets (statuses, kinds). The values in the diagrams are the full sets.
- **JSON**: `jsonb` only for values that are read and written as a whole and never joined on (palette, plan summary, design document, QC report, agent message history). Anything queried or referenced gets a column or a table. The Zod schemas for these values and for the enums are in `packages/db/src/values/`.
- **Timestamps**: domain tables use `timestamp with time zone` (Better Auth's tables do not). Every table has `created_at`; mutable tables also have `updated_at`. The diagrams omit both. Use the helpers in `schema/columns.ts`.
- **Deletes**: everything below `brand` cascades from it, and `brand` cascades from `user`. Assets are never deleted, only discarded. Deleting a product photo deletes its **Product**; a **Product** that is removed or gets another photo takes the old photo with it, unless that photo passed its **Photo check**; deleting a logo that any **Brand kit** version uses is rejected.

## Brand, Brand kit, Media, Product

```mermaid
erDiagram
  user ||--o| brand : "owns (MVP: one)"
  brand ||--o{ brand_kit : "has versions"
  brand ||--o{ media : "library"
  brand ||--o{ product : sells
  media ||--o| product : "photo of"
  media |o--o{ brand_kit : "logo dark / light"

  user {
    text id PK "Better Auth"
    text display_language "additionalField"
    text content_language "additionalField"
  }
  brand {
    uuid id PK
    text owner_user_id FK "unique"
    text name
    enum category "food_drink, fashion, beauty, crafts, services, other"
    text city
    text main_customer
  }
  brand_kit {
    uuid id PK
    uuid brand_id FK
    int version "unique per brand"
    enum status "proposed, approved, rejected"
    enum source "agent, user"
    jsonb palette "role to hex, name, share"
    jsonb fonts "heading, body"
    uuid logo_on_dark_media_id FK
    uuid logo_on_light_media_id FK
    jsonb tone "tone, address, emoji, avoid"
    timestamp approved_at
  }
  media {
    uuid id PK
    uuid brand_id FK
    enum kind "logo, logo_variant, product_photo, place_photo, past_post, background, asset_render"
    text storage_key
    text cutout_key "product_photo only"
    int cutout_width
    int cutout_height
    jsonb photo_problems "product_photo only"
    text mime
    int width
    int height
    int size_bytes
  }
  product {
    uuid id PK
    uuid brand_id FK
    uuid photo_media_id FK "unique"
    text name
    int price_idr "nullable"
  }
```

- `brand.owner_user_id` is unique: one **Brand** per account (ADR 0006).
- `brand_kit.palette` has exactly one colour per role: `mainBackground`, `secondaryBackground`, `accent`, `headingOnDark`, `lightBackground`. **Layouts** and the **Brand check** look a colour up by its role. `share` is the percentage measured in the brand's files. It belongs to the colour, so it stays when a colour moves to another role, and is null only for a colour that is not in the files.
- `brand_kit.fonts` holds font catalogue ids. A font is null while a proposed kit still needs the user to choose it.
- `brand_kit` rows are versions (ADR 0005). `status = proposed` is waiting for its **Approval**, and the user's changes are saved on that row; an approved version never changes; a version with `source = user` is created `approved`. The active kit is the brand's highest approved `version`.
- `logo` is the one file the seller uploaded for the agent to read. `logo_variant` is a logo made or uploaded for one background only. A kit's two logos can be of either kind. A new `logo` replaces the old one; an old one that a kit version uses becomes a `logo_variant`, so a brand always has at most one `logo`.
- `brand_kit.logo_on_dark_media_id` is the logo to put **on a dark background**, and `logo_on_light_media_id` the one for a light background. The names are about the design, not the colour of the logo or the app theme.
- `media` holds uploads and the PNG render of every **Asset version** (`kind = asset_render`), because the Media page lists both. `kind = background` is the generated picture behind a design; the layers of `design_doc` point at it. No foreign key protects an image inside a `design_doc`, so `media.remove` looks there itself. `cutout_key` is the product photo with its background removed and the empty space around it cut away, so it has its own size. The worker makes it (ADR 0012).
- `media.photo_problems` is the result of the **Photo check**: null before it has run, an empty list for a photo that passed, and otherwise the reasons why it was rejected (`photoProblems` in `values/brand.ts`).
- A **Product** is a product photo plus a name and an optional price, so `product.photo_media_id` is unique.
- `user.display_language` and `user.content_language` are Better Auth `additionalFields`, read with the session. There is no preference table. They are declared in `createAuth`; both default to `id`.

## Campaign, Asset, Approval, Agent run, Export

Tables from the first diagram appear again only as relation endpoints.

```mermaid
erDiagram
  brand ||--o{ campaign : runs
  brand ||--o{ agent_run : ""
  brand_kit ||--o{ campaign : "pinned by"
  campaign ||--o{ asset : "plan items"
  asset ||--|{ asset_version : versions
  asset ||--o| scheduled_post : "if publish_at"
  product |o--o{ asset : features
  media |o--o| asset_version : "render PNG"
  campaign ||--o{ approval : "plan"
  asset_version ||--o{ approval : "asset"
  brand_kit ||--o{ approval : "brand kit"
  campaign ||--o{ export : ""
  export ||--|{ export_item : ""
  asset_version ||--o{ export_item : ""
  campaign ||--o{ agent_run : ""
  agent_run ||--o{ agent_step : "activity log"
  asset ||--o{ agent_run : "revision"
  agent_run ||--o{ approval : "waits on"

  campaign {
    uuid id PK
    uuid brand_id FK
    uuid brand_kit_id FK "pinned version"
    text name
    text goal
    date period_start
    date period_end
    jsonb plan "audience, key message, cta, tone, discount, assumptions"
    int replan_count
    enum content_language "id, en"
  }
  asset {
    uuid id PK
    uuid campaign_id FK
    int position
    text title
    text format_key "preset or custom"
    int width
    int height
    timestamp publish_at "nullable"
    text caption
    jsonb copy "headline, subline, cta"
    text layout_key
    uuid product_id FK "nullable"
    enum status "planned, generating, qc_failed, ready, approved, rejected, discarded"
    uuid current_version_id FK
    bool changed_by_user
    int revision_count
  }
  asset_version {
    uuid id PK
    uuid asset_id FK
    int version
    enum reason "initial, auto_fix, revision, edit"
    jsonb design_doc
    uuid render_media_id FK
    int qc_score
    jsonb qc_report
    bool qc_passed
  }
  approval {
    uuid id PK
    enum kind "brand_kit, plan, asset"
    uuid brand_kit_id FK "kind = brand_kit"
    uuid campaign_id FK "kind = plan"
    uuid asset_version_id FK "kind = asset"
    uuid agent_run_id FK "nullable"
    enum decision "pending, approved, rejected"
    text note
    text_array quick_reasons
    text decided_by FK
    timestamp decided_at
  }
  agent_run {
    uuid id PK
    uuid brand_id FK
    uuid campaign_id FK "nullable"
    uuid asset_id FK "revision only"
    enum kind "brand_kit, campaign, revision"
    enum status "queued, running, waiting_approval, paused, done, failed"
    jsonb messages "AI SDK ModelMessage array"
    text error
  }
  agent_step {
    uuid id PK
    uuid run_id FK
    int seq "unique per run"
    text tool_call_id "the model's id for the call"
    text tool
    jsonb input
    jsonb output
    enum status "running, ok, error"
    int duration_ms
  }
  scheduled_post {
    uuid id PK
    uuid asset_id FK "unique"
    timestamp scheduled_at
    text channel "null for custom"
    enum status "scheduled, posted"
  }
  export {
    uuid id PK
    uuid campaign_id FK
    enum format "png, zip"
    text storage_key
    enum status "queued, ready, failed"
  }
  export_item {
    uuid export_id PK
    uuid asset_version_id PK
  }
  background_cache {
    text prompt_hash PK
    text provider
    text model
    text storage_key
  }
```

- `campaign.name` and `plan` are null until the agent proposes the **Plan**; only the **Goal** exists at the start. `period_start` and `period_end` stay null when the **Goal** gives no dates.
- **Plan items are `asset` rows** in `planned` status; there is no plan-item table. The **Plan** summary lives in `campaign.plan`.
- `asset.changed_by_user` marks a **Plan item** the user added or edited. The agent has to keep it when it makes the **Plan** again, and the flag stays while the texts do.
- `asset.status` goes from `planned` to `generating` with the first render. The **Brand check** then makes it `ready`, or `qc_failed` when no **Auto-fix** is left. Assets from before the check existed are `ready` with empty `qc_*` columns.
- The user's decision sets the other statuses: `approved`, `discarded`, and `rejected` while the agent works on a **Revision**. The checked **Revision** is `ready` or `qc_failed` again. Taking back an **Approval** or a discard goes to the status the latest version had before. The **Campaign** stays `designs_ready` through all of this.
- `asset.revision_count` counts the requests, at most `MAX_REVISIONS`. Trying a stopped **Revision** again does not count, and leaving the design out before there is a new version gives the request back.
- `asset.current_version_id` is nullable (no version exists until the first render) and points at the latest `asset_version`.
- `asset_version.render_media_id` is null until the PNG is stored, and the `qc_*` columns are null until the **Brand check** has run on that version. The two change together for an **Edit**.
- `asset_version.design_doc` is a `DesignDoc` (`docs/layouts.md`). It keeps the text and photo it was made from, so an old version stays complete. `asset.copy` is the text the user approved in the **Plan**; an **Auto-fix** changes only the text in the design, so the difference is what the agent corrected. An **Edit** also writes the texts the user changed to `asset.copy`, because those are theirs.
- **Asset versions**: `initial` is the first render. Every **Auto-fix** (`auto_fix`) and **Revision** (`revision`) adds a version. So does every **Edit** (`edit`). Its version is written without a PNG and with empty `qc_*` columns, and becomes the asset's `current_version_id` once the **Brand check** has a result. Until then the asset keeps its status, nothing else can happen to it and it cannot be downloaded. An **Edit** that could not be checked is deleted again, so the design and its **Approval** stay. Only the latest version can be approved or exported, which is how an edit voids an **Approval**.
- **Approval subjects** are three nullable foreign keys with a CHECK constraint: exactly the one matching `kind` is set (`brand_kit_id` for `brand_kit`, `campaign_id` for `plan`, `asset_version_id` for `asset`). Asset approvals point at the version the human saw.
- `approval.decided_at` is set exactly when `decision` is no longer `pending` (CHECK constraint).
- `approval.agent_run_id` is the run waiting on the decision. Deciding the approval enqueues that run's resume job (ADR 0002). It is null for `kind = asset`: no run waits for that decision, so the row is written when the user decides and is never `pending`. A rejection starts a new `revision` run with the same `created_at` as the decision. A run belongs to the last rejection that is not newer than itself, also when it is a second try.
- `agent_run.asset_id` is set only for `kind = revision`; `campaign_id` is null only for `kind = brand_kit` (CHECK constraint).
- `agent_step` is the activity log the UI polls; `(run_id, seq)` is unique. `tool_call_id` links a step to its call in `agent_run.messages`: a step whose call is not in there belongs to a turn that was never saved, and is deleted when that turn runs again. The `output` of a `generate_background` step holds the item, the `background_cache` key of its picture and the photo the scene was made for, which is how `render_template` finds it.
- The `export` table is `campaignExport` in TypeScript, because `export` is a reserved word.
- `export_item` links an export to the exact versions it contains. A `png` export is `ready` at once and has no `storage_key`, because its file is the render of that version. The file behind a ZIP's `storage_key` is gone after about a day; the row stays as a record.
- `scheduled_post.asset_id` is unique: one reminder per **Asset**, meant for an approved asset with a `publish_at`. Nothing creates these rows; `/calendar` reads `asset.publish_at` directly for approved designs so dates never differ from the plan.
- `background_cache` is keyed by a hash of the prompt, provider, model and size, and is shared by all brands. Its files are under `backgrounds/`. A brand that uses a background stores its own copy, because removing a Media file also deletes what is behind its key.

## Derived values (no table)

- **Campaign stage** (goal, plan, design, review, export) is computed from the campaign's approvals and asset statuses.
- **Quota** usage for the current period:
  - campaigns: `campaign` rows the account created in the period that have a **Plan**, or whose first plan is still being made;
  - assets: `asset_version` rows with `reason = initial` rendered in the period. Planned but never generated assets do not count; discarded ones still do, because the image cost was spent.
  - The period is the calendar month in Jakarta time, or the calendar day there for the account whose email matches `DEMO_ACCOUNT_EMAIL` (only production sets it, `docs/env.md`).
- **Home activity log**: a union of decided approvals, notable agent steps and exports, newest first. Add an `activity` table only if this query becomes too slow.
