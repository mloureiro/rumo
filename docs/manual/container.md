# Container image of the API

One image carries the API and the browser client's build. The API serves the client from `WEB_ROOT` (ADR-0006), so a
hosted board is this one container and a Postgres database.

| Fact       | Value                                                                            |
| ---------- | -------------------------------------------------------------------------------- |
| Image      | `ghcr.io/mloureiro/rumo-api`                                                     |
| Tag        | `sha-<commit>`, the full 40-character commit on `main`; pushed once, never moved |
| Platforms  | `linux/amd64`, `linux/arm64` in one index                                        |
| User       | `1000:1000` (`node`)                                                             |
| Entrypoint | `["node", "/app/api/main.js"]`                                                   |
| Cmd        | `["serve"]`; `pair` and `import` are the other commands                          |
| Port       | `4000` (`PORT`)                                                                  |
| `WEB_ROOT` | `/app/web`                                                                       |

The image sets `NODE_ENV=production`, `PORT=4000`, `WEB_ROOT=/app/web` and `GIT_SHA`. It sets no `HOST`: with
`PUBLIC_URL` set the API signs users in and binds `0.0.0.0`; with `NO_LOGIN_USER` it binds `127.0.0.1`, which nothing
outside the container reaches.

## What the container needs

- `PUBLIC_URL`: the board's https address in the browser.
- `DATABASE_URL`: `postgres://board_app:<password>@<host>:5432/<database>`. The user must be `board_app`.
- `DATABASE_ADMIN_URL`: a different Postgres user that may create roles and tables. With it set, every start creates or
  updates the `board_app` role with the password from `DATABASE_URL` and applies the pending migrations, under an
  advisory lock. Without it the API changes nothing and refuses to start on a database that is not migrated.

The image declares no volume and no health check. The process stops with exit code 0 on `SIGTERM`.

## Build it yourself

From the repository root:

```bash
docker build --file apps/api/Dockerfile --tag rumo-api .
```

The `API image` workflow builds both platforms on every push, starts the image against Postgres, and pushes the index
on `main`. The pushed reference with its digest is in the run's summary.
