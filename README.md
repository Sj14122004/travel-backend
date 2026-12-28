# TRAVEL LINK

It is a tinder for solo travellers. A traveller can find partners for visiting any place.

This is the API. The website is in [travel-frontend](https://github.com/Sj14122004/travel-frontend).

Built with Express, TypeScript, MongoDB, Socket.IO and Redis (optional).

## Installation

You need Node.js 20.19 or newer, and a MongoDB replica set. MongoDB Atlas is one already.

```bash
npm install
cp .env.example .env
npm run build
npm run dev
```

The API answers at http://localhost:3000. While editing, run `npm run watch` in a second terminal.

To run everything locally instead, with two API servers behind a load balancer, MongoDB and Redis:

```bash
docker compose up --build
```

Docker Compose reads the keys in `.env`, but always uses its own database.

## Environment Variables

[.env.example](.env.example) explains each one and marks which are required.

## API

Every route is described in [docs/openapi.yaml](docs/openapi.yaml). Paste it into https://editor.swagger.io to browse it. A test fails if a route is missing from it.

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Run the tests on a throwaway database. They never use `.env` |
| `npm run typecheck` | Check types |
| `npm run audit:prod` | Look for known vulnerabilities |
| `npm start` | Start for production, after `npm run build` |
| `npm run start:worker` | Send queued emails in a separate process. Needs Redis, and `RUN_WORKER=false` on the API |
| `npm run db:indexes` | List missing database indexes. Add `-- --apply` to create them |
| `npm run db:make-admin -- <email>` | Make a verified user the first admin |
| `npm run db:backup` | Make an encrypted backup |
| `npm run db:test-restore -- <file>` | Prove that a backup restores, using an empty database |

The `db:` commands use the database in `.env`, so build first and check which database that is.

## Deployment

Every push runs the checks, and Vercel publishes each push to `main`. To publish only after the checks pass, open the repository's **Settings > Secrets and variables > Actions** and add:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `VERCEL_TOKEN` | A token from your Vercel account settings |
| Secret | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | From the Vercel team and project settings |
| Variable | `PRODUCTION_URL` | Address of the API, for example `https://your-api.vercel.app` |
| Variable | `DEPLOY_ENABLED` | `true` |

Then turn off Vercel's own deployments for this repository (**Project > Settings > Git**). Otherwise Vercel also publishes every push, without waiting for the tests.

If the new version fails its check after going live, the previous one is put back automatically.

Publish the website and the API together: logging out needs the new version of both.

After the first deployment, run `npm run db:indexes -- --apply` once.

### Where to host it

The API works on Vercel, but Vercel does not keep a server running. Live chat, video calls and the email queue work best on a host that does, such as Render, Railway or a virtual machine. The [Dockerfile](Dockerfile) is ready for that.

To run several copies, set `REDIS_URL` on all of them and enable sticky sessions in the load balancer, as in [deploy/nginx.conf](deploy/nginx.conf).

## Operations

| Need | Where |
| --- | --- |
| Is the process running? | `GET /health/live` |
| Can it serve users? | `GET /health/ready` |
| Metrics for Prometheus | `GET /metrics` with `Authorization: Bearer <METRICS_TOKEN>` |
| P95 latency of each route | `GET /api/v1/admin/latency` as an admin |
| Who changed what | `GET /api/v1/admin/audit` as an admin |
| Errors | Sentry, once `SENTRY_DSN` is set |
| Traces | Any OpenTelemetry collector, once `OTEL_EXPORTER_OTLP_ENDPOINT` is set |

P95 across all copies in Prometheus:

```promql
histogram_quantile(0.95, sum by (le, method, route) (rate(http_request_duration_seconds_bucket[10m])))
```

Every reply has an `X-Request-Id` header. Search the logs for it to follow one request.

### Backups

[backup.yml](.github/workflows/backup.yml) backs up the database every night, encrypts it, uploads it, and restores it into an empty database to prove it works. To turn it on, add these to the repository:

- Secrets: `BACKUP_MONGO_URL` (a read-only database user is enough), `BACKUP_PASSPHRASE`, `BACKUP_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`. Add `BACKUP_S3_ENDPOINT` for storage outside AWS, such as Cloudflare R2.
- Variables: `BACKUP_ENABLED` = `true`, and `AWS_REGION` if it is not `us-east-1`.

Keep the passphrase somewhere safe outside GitHub. A backup cannot be opened without it. Set the bucket to delete old files after the time you choose.

To restore: `RESTORE_MONGO_URL=<target> BACKUP_PASSPHRASE=<passphrase> bash scripts/restore.sh <file>`

### Uptime alerts

[uptime.yml](.github/workflows/uptime.yml) checks the API and the website every 15 minutes, and GitHub emails you when one is down. Set the variables `PRODUCTION_URL`, `FRONTEND_URL` and `UPTIME_ENABLED` = `true`.

## Screenshots

![Travel Link screenshot](<Screenshot 2024-08-17 155259.png>)

![Travel Link screenshot](<Screenshot 2024-08-17 153032.png>)

![Travel Link screenshot](<Screenshot 2024-08-17 154033.png>)

## Author

- GitHub: [@Sj14122004](https://github.com/Sj14122004)

## Credits

- Original project by David Goyal: [LinkedIn](https://www.linkedin.com/in/david-goyal), [X](https://x.com/David__Goyal)
