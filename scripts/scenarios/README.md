# Webapp test scenarios

This script puts the local platform database into a named state for four Clerk test personas. You then sign in as a persona and click through the real webapp. It changes no webapp code and adds no test-only access path.

```bash
uv run --project scripts --with 'psycopg[binary]' python scripts/scenarios/run.py --list
uv run --project scripts --with 'psycopg[binary]' python scripts/scenarios/run.py invite-pending
```

`--with 'psycopg[binary]'` uses psycopg's bundled libpq. Drop it if your Python can load the system libpq.

Each run removes everything linked to the personas: their apps, app instances and invitations. It then seeds the scenario and prints who to sign in as and which URLs to open. Data that doesn't belong to a persona is never touched. Run `reset` to clear persona data without seeding anything.

Configuration comes from `webapp/.env`: `DATABASE_URL`, `CLERK_SECRET_KEY` and, optionally, `WEBAPP_URL` (default `http://localhost:3000`). The script refuses to run unless the database host is local and the Clerk key is a development `sk_test_` key.

## Personas

| Persona | Email | Role |
|---|---|---|
| Olive Owner | `forkling-owner+clerk_test@example.com` | Owns apps and shares them |
| Cody Collaborator | `forkling-collab+clerk_test@example.com` | Receives shares |
| Nia Newbie | `forkling-newbie+clerk_test@example.com` | Has nothing |
| Sam Stranger | `forkling-stranger+clerk_test@example.com` | Wrong email, no access |

The script creates each persona in the Clerk development instance on first use. To sign in, choose the email code option and enter `424242`. Clerk sends no email to `+clerk_test` addresses. Use a separate browser profile or private window for each persona you want signed in at the same time.

## Scenarios

| Scenario | What you can check |
|---|---|
| `first-login` | Newbie has no platform user row: empty Apps page, Start here, first profile save |
| `empty` | Both "no apps" empty states |
| `owner-apps` | Published personal and collaborative apps, a draft that can't be opened, a truncated long name |
| `many-apps` | 24 owned and 6 shared apps, for scrolling |
| `share-ready` | Owner's Share panel: create a link, send an email invite, revoke |
| `invite-pending` | Receiving a share: accept a link or email invite, wrong-email rejection, owner sees `accepted` |
| `invite-dead` | Expired, revoked and already-accepted invitation links |
| `shared-with-me` | "Shared with you", no Share tab for non-owners, shared vs private data, no access for strangers |

Seeded app names start with `[fixture]`.

## Caveats

- An app can only be opened if it has a live URL. Fixtures borrow the `live_url` of the newest published app that doesn't belong to a persona, or of `--source-app <uuid>`. With no published app, every fixture is a draft.
- Collaborative fixtures also borrow the source app's Neon database. Their data lands in that database, and database calls fail if the source has no Neon database. Pass a published collaborative app as `--source-app` to test collaborative data.
- Email invites from `share-ready` are sent through Resend. Invite a persona address rather than a real inbox.
- The local database needs every migration in `workspace/database/migrations`, including `migration_10.sql` (`app_invitation`), which sharing depends on.
