# Deploy

Two sites run on the owner's VPS: **production**, which the public and the judges use, and **staging**, a preview for the team. The decisions behind them are in `docs/product-brief.md` 9 and ADR 0001.

## Production

`https://visora.rugefx.dev` is open to everyone. It is the same as staging, except for what this table says. `docker-compose.production.yml` takes its containers from `docker-compose.staging.yml`, so a change to a service there reaches both sites.

| Part          | Where                                                                                                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkout      | `/opt/apps/visora`                                                                                                                                                                                                                          |
| Containers    | `docker-compose.production.yml`, project `visora-production`: `web` on `127.0.0.1:3100`, `rustfs` on `127.0.0.1:3103`, and `worker`, `migrate` and `postgres`, which are not published                                                      |
| Settings      | The same three files as staging, with their own generated secrets and their own `ANTHROPIC_API_KEY`. `DESIGN_GALLERY` is not set, so `/design` answers 404. The models are those of staging, so what was tried there is what the judges see |
| HTTPS, access | In `/etc/caddy/Caddyfile`: `visora.rugefx.dev` and `visora-files.rugefx.dev`, both without `basic_auth`. Cloudflare proxies both                                                                                                            |
| Backups       | `~/backups/visora`, every night at 02:30, kept for 7 days                                                                                                                                                                                   |

The Compose project is **not** called `visora`: that is the local database of the development checkout on the same machine.

### Update it

Try the change on staging first. Production does not follow `main` by itself. On the VPS:

```sh
cd /opt/apps/visora
scripts/backup-production.sh
git switch main && git pull --ff-only
docker compose -f docker-compose.production.yml up -d --build
```

The site stays up while the images are built, and is away for some seconds when the containers are replaced. Running **Agent runs** continue in the new worker.

### Go back to the version before

```sh
cd /opt/apps/visora
git log --oneline -5                  # find the last good commit
git switch --detach <commit>
docker compose -f docker-compose.production.yml up -d --build
```

Migrations are not undone. An older version usually works with a newer database; when it does not, also put the backup from before the update back. Return to `main` with the steps under "Update it".

### Backups

`scripts/backup-production.sh` saves the database. Cron runs it, and its log is `~/backups/visora/backup.log`. The backups are on the same disk as the site and do not hold the files of users, which are in the volume `visora-production_rustfs_data`. So they help against a bad migration or a wrong delete, not against losing the server.

To put one back, which **replaces everything** saved since then:

```sh
cd /opt/apps/visora
docker compose -f docker-compose.production.yml stop web worker
docker compose -f docker-compose.production.yml exec -T postgres \
  sh -c 'dropdb -U postgres --force visora && createdb -U postgres visora && pg_restore -U postgres -d visora --exit-on-error' \
  < ~/backups/visora/<file>.dump
docker compose -f docker-compose.production.yml up -d
```

To only look inside a backup, restore it into a database with another name.

### Visitors' addresses

Better Auth limits sign-in attempts per IP address, which it reads from `X-Forwarded-For`. Behind Cloudflare, Caddy would fill in an address of Cloudflare there, and strangers would share one limit. So the Caddy site passes on `CF-Connecting-IP`, but only for requests that really come from [Cloudflare's addresses](https://www.cloudflare.com/ips/).

## Staging

`https://visora-staging.rugefx.dev` is a preview for the team, on the owner's VPS. It runs the production build with its own database, and it is the only production build that shows the `/design` gallery. One shared username and password protect the whole site; ask the lead for them.

| Part          | Where                                                                                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkout      | `/opt/apps/visora-staging`, separate from any development checkout                                                                                                                                                                                          |
| Containers    | `docker-compose.staging.yml`: `web` on `127.0.0.1:3101`, `worker`, `migrate` (one-shot: migrations and storage bucket), `postgres`, `rustfs` on `127.0.0.1:3102`                                                                                            |
| Settings      | `.env` (`POSTGRES_PASSWORD`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`), `apps/web/.env` and `apps/worker/.env` (`ANTHROPIC_API_KEY`, `AGENT_MODEL`, `QC_MODEL`, `IMAGE_MODEL=flux-3.1-image`, `CLOUDFLARE_*`; optional) in that checkout, all git-ignored |
| HTTPS, access | In `/etc/caddy/Caddyfile`: `visora-staging.rugefx.dev`, with `basic_auth`, and `visora-staging-files.rugefx.dev` for the files, without it. Cloudflare proxies both                                                                                         |

### Update it

Staging does not follow `main` by itself yet. On the VPS:

```sh
cd /opt/apps/visora-staging
git switch main && git pull
docker compose -f docker-compose.staging.yml up -d --build
```

New migrations run before the web and worker containers start. If one fails, neither starts; read `docker compose -f docker-compose.staging.yml logs migrate`.

### Object storage

Browsers upload and load images straight from RustFS, so it has its own subdomain, `visora-staging-files.rugefx.dev`, proxied by Caddy to `127.0.0.1:3102`. Leave `basic_auth` off that site: it would break the signed links, and the bucket is private anyway. `apps/web/.env` needs:

- `S3_ENDPOINT=http://rustfs:9000` and `S3_PUBLIC_ENDPOINT=https://visora-staging-files.rugefx.dev`;
- `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` with the same values as in `.env`. Generate the secret; never use the local defaults on a server.

Cloudflare may stay on for this subdomain: files are stored as `Cache-Control: private`, so it does not cache them. Do not add a cache rule for it, because a cached file would outlive its signed link.

### Good to know

- `@public` variables such as `DESIGN_GALLERY` and `BETTER_AUTH_URL` are fixed when the image is **built**. After you change one in `apps/web/.env`, rebuild; a restart is not enough.
- `apps/web/Dockerfile` builds both images. The worker is its `worker` stage and runs from source with Bun.
- The worker gets `DATABASE_URL` from `POSTGRES_PASSWORD`, so that password has to be safe in a URL (letters and digits). Its storage settings come from the same `.env`.
- Stopping the worker gives running **Agent runs** 20 seconds. After that they go back to the queue, and the new container continues them.
- Staging data is disposable. Never put real customer data or production API keys there.
