#!/usr/bin/env python3
"""Seed named webapp states for Clerk test personas in the local platform database.

Each run clears everything linked to the personas, seeds one scenario, and
prints who to sign in as and which URLs to open. Only local databases and Clerk
development instances are accepted.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse
from uuid import uuid4

import httpx
import psycopg


ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = Path(os.environ.get("SCENARIO_ENV_FILE", ROOT / "webapp" / ".env"))
CLERK_API = "https://api.clerk.com/v1"
LOCAL_DATABASE_HOSTS = {"localhost", "127.0.0.1", "::1", "postgres"}
TEST_CODE = "424242"
PREFIX = "[fixture]"


class ScenarioFailure(RuntimeError):
    pass


@dataclass(frozen=True)
class Persona:
    key: str
    email: str
    first_name: str
    last_name: str

    @property
    def name(self) -> str:
        return f"{self.first_name} {self.last_name}"


PERSONAS = {
    persona.key: persona
    for persona in (
        Persona("owner", "forkling-owner+clerk_test@example.com", "Olive", "Owner"),
        Persona("collaborator", "forkling-collab+clerk_test@example.com", "Cody", "Collaborator"),
        Persona("newbie", "forkling-newbie+clerk_test@example.com", "Nia", "Newbie"),
        Persona("stranger", "forkling-stranger+clerk_test@example.com", "Sam", "Stranger"),
    )
}


def load_dotenv(path: Path) -> None:
    """Load `path` without overriding the environment. A repeated key keeps its
    last value, as Next.js does, since `webapp/.env` repeats placeholder keys."""
    if not path.exists():
        return
    values: dict[str, str] = {}
    for raw_line in path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if not separator or not key.strip():
            raise ScenarioFailure(f"Invalid .env entry in {path}: {raw_line!r}")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values[key.strip()] = value
    for key, value in values.items():
        os.environ.setdefault(key, value)


def required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ScenarioFailure(f"{name} is required; set it in {ENV_FILE}.")
    return value


def guarded_config() -> tuple[str, str]:
    """Refuse anything other than a local database and a Clerk development key."""
    database_url = required("DATABASE_URL")
    host = urlparse(database_url).hostname or ""
    if host not in LOCAL_DATABASE_HOSTS:
        raise ScenarioFailure(f"DATABASE_URL host {host!r} is not local; scenarios only seed local databases.")
    clerk_secret = required("CLERK_SECRET_KEY")
    if not clerk_secret.startswith("sk_test_"):
        raise ScenarioFailure("CLERK_SECRET_KEY is not a development key; scenarios only create Clerk test users.")
    return database_url, clerk_secret


# ---------------------------------------------------------------------------
# Clerk


def clerk_user_id(client: httpx.Client, persona: Persona) -> str:
    """Find or create the persona's Clerk test user."""
    found = client.get("/users", params={"email_address": persona.email})
    found.raise_for_status()
    users = found.json()
    if users:
        return users[0]["id"]
    created = client.post("/users", json={
        "email_address": [persona.email],
        "first_name": persona.first_name,
        "last_name": persona.last_name,
        "skip_password_requirement": True,
    })
    if created.is_error:
        raise ScenarioFailure(f"Clerk rejected test user {persona.email}: {created.text}")
    return created.json()["id"]


# ---------------------------------------------------------------------------
# Database


@dataclass(frozen=True)
class User:
    id: int
    uuid: str
    auth_sub: str


@dataclass(frozen=True)
class Source:
    live_url: str | None
    neon_connection_uri: str | None


class Seeder:
    def __init__(self, connection: psycopg.Connection, subs: dict[str, str], source_app: str | None) -> None:
        self.db = connection
        self.subs = subs
        self.source_app = source_app
        self.users: dict[str, User] = {}
        self.minute = 0
        self.warnings: list[str] = []

    # -- personas ----------------------------------------------------------

    def persona_user_ids(self) -> list[int]:
        rows = self.db.execute(
            'select id from "user" where auth_sub = any(%s) or email = any(%s)',
            [list(self.subs.values()), [persona.email for persona in PERSONAS.values()]],
        ).fetchall()
        return [row[0] for row in rows]

    def user(self, key: str) -> User:
        if key in self.users:
            return self.users[key]
        persona = PERSONAS[key]
        auth_sub = self.subs[key]
        row = self.db.execute(
            'update "user" set email = %s, name = %s where auth_sub = %s returning id, uuid',
            [persona.email, persona.name, auth_sub],
        ).fetchone()
        if not row:
            row = self.db.execute(
                'insert into "user" (auth_sub, email, name) values (%s, %s, %s) '
                "on conflict (email) do update set auth_sub = excluded.auth_sub, name = excluded.name "
                "returning id, uuid",
                [auth_sub, persona.email, persona.name],
            ).fetchone()
        self.users[key] = User(row[0], str(row[1]), auth_sub)
        return self.users[key]

    def reset(self) -> None:
        """Delete apps, instances and invitations linked to personas. Other data is untouched."""
        user_ids = self.persona_user_ids()
        if not user_ids:
            return
        app_ids = [row[0] for row in self.db.execute("select id from app where owner = any(%s)", [user_ids]).fetchall()]
        self.db.execute(
            "delete from capability_grant where app_user_instance_id in "
            "(select id from app_user_instance where user_id = any(%s) or app_id = any(%s))",
            [user_ids, app_ids],
        )
        self.db.execute("delete from app_user_instance where user_id = any(%s) or app_id = any(%s)", [user_ids, app_ids])
        self.db.execute("delete from app_invitation where invited_by_user_id = any(%s) or app_id = any(%s)", [user_ids, app_ids])
        self.db.execute("update app set current_version = null where id = any(%s)", [app_ids])
        self.db.execute("delete from app_version where app_id = any(%s)", [app_ids])
        self.db.execute("delete from builds where app_id = any(%s)", [app_ids])
        self.db.execute("delete from app where id = any(%s)", [app_ids])

    def forget(self, key: str) -> None:
        """Remove a persona's platform row so their next sign-in is a first visit."""
        self.db.execute('delete from integration_connection where user_id in (select id from "user" where auth_sub = %s)', [self.subs[key]])
        self.db.execute('delete from "user" where auth_sub = %s or email = %s', [self.subs[key], PERSONAS[key].email])
        self.users.pop(key, None)

    # -- apps --------------------------------------------------------------

    def source(self, mode: str) -> Source:
        """The published app whose live URL (and Neon database) fixtures borrow."""
        persona_ids = self.persona_user_ids()
        if self.source_app:
            row = self.db.execute(
                "select live_url, neon_connection_uri from app where uuid = %s", [self.source_app],
            ).fetchone()
            if not row or not row[0]:
                raise ScenarioFailure(f"--source-app {self.source_app} does not exist or is not published.")
        else:
            row = self.db.execute(
                "select live_url, neon_connection_uri from app "
                "where live_url is not null and not (owner = any(%s)) "
                "order by (database_mode = %s) desc, created_at desc limit 1",
                [persona_ids, mode],
            ).fetchone()
        if not row:
            self.warn("No published app to borrow a live URL from; fixture apps are drafts and cannot be opened. Publish one app, or pass --source-app.")
            return Source(None, None)
        if mode == "collaborative" and not row[1]:
            self.warn("The source app has no Neon database, so collaborative fixtures open but their database calls fail. Pass --source-app with a published collaborative app for that.")
        if mode == "collaborative" and row[1]:
            self.warn("Collaborative fixtures share the source app's Neon database; data written in them lands there.")
        return Source(row[0], row[1])

    def warn(self, message: str) -> None:
        if message not in self.warnings:
            self.warnings.append(message)

    def app(self, owner: str, name: str, *, collaborative: bool = False, published: bool = True) -> str:
        mode = "collaborative" if collaborative else "personal"
        source = self.source(mode) if published else Source(None, None)
        # Stagger creation times so the newest-first ordering is stable.
        self.minute += 1
        row = self.db.execute(
            "insert into app (name, owner, database_mode, live_url, neon_connection_uri, created_at) "
            "values (%s, %s, %s, %s, %s, now() - make_interval(mins => %s)) returning id, uuid",
            [f"{PREFIX} {name}", self.user(owner).id, mode, source.live_url,
             source.neon_connection_uri if collaborative else None, 1000 - self.minute],
        ).fetchone()
        self.db.execute("insert into app_user_instance (app_id, user_id) values (%s, %s)", [row[0], self.user(owner).id])
        return str(row[1])

    def share(self, app_uuid: str, key: str) -> None:
        self.db.execute(
            "insert into app_user_instance (app_id, user_id) select id, %s from app where uuid = %s "
            "on conflict (app_id, user_id) do nothing",
            [self.user(key).id, app_uuid],
        )

    def invite(self, app_uuid: str, *, email: str | None = None, status: str = "pending", expired: bool = False) -> str:
        """Create an invitation and return its raw token, which is never stored."""
        token = str(uuid4())
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        self.db.execute(
            "insert into app_invitation (app_id, invited_by_user_id, invitee_email, token_hash, status, expires_at) "
            "select app.id, app.owner, %s, %s, %s, now() + make_interval(days => %s) from app where app.uuid = %s",
            [email.lower() if email else None, token_hash, status, -1 if expired else 7, app_uuid],
        )
        return token


# ---------------------------------------------------------------------------
# Scenarios


class Sheet:
    """What to do after seeding: who to sign in as and where to go."""

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.steps: list[tuple[str, list[str]]] = []

    def url(self, path: str) -> str:
        return f"{self.base_url}{path}"

    def step(self, persona: str, *lines: str) -> None:
        self.steps.append((persona, list(lines)))

    def print(self, title: str, warnings: list[str]) -> None:
        print(f"\nScenario: {title}\n")
        for index, (key, lines) in enumerate(self.steps, start=1):
            persona = PERSONAS[key]
            print(f"{index}. Sign in as {persona.name} <{persona.email}> (email code {TEST_CODE})")
            for line in lines:
                print(f"   - {line}")
        for warning in warnings:
            print(f"\nWarning: {warning}")
        print()


def first_login(seed: Seeder, sheet: Sheet) -> None:
    seed.forget("newbie")
    sheet.step("newbie",
               f"Open {sheet.url('/')}: both app sections are empty.",
               f"Open {sheet.url('/start')}: onboarding.",
               f"Open {sheet.url('/settings')} and save your profile: there is no platform user row yet.")


def empty(seed: Seeder, sheet: Sheet) -> None:
    seed.user("newbie")
    sheet.step("newbie", f"Open {sheet.url('/')}: 'You have not created any apps yet' and 'Nothing has been shared with you yet'.")


def owner_apps(seed: Seeder, sheet: Sheet) -> None:
    personal = seed.app("owner", "Habit tracker")
    collaborative = seed.app("owner", "Team standup board", collaborative=True)
    seed.app("owner", "Unfinished recipe book", published=False)
    seed.app("owner", "An application with a remarkably long name that should truncate cleanly inside its tile")
    sheet.step("owner",
               f"Open {sheet.url('/')}: four apps under 'Your apps'; the draft is not clickable; the long name truncates.",
               f"Personal app: {sheet.url(f'/apps/{personal}')}",
               f"Collaborative app: {sheet.url(f'/apps/{collaborative}')}")


def many_apps(seed: Seeder, sheet: Sheet) -> None:
    for index in range(1, 25):
        seed.app("owner", f"Owned app {index:02d}", collaborative=index % 3 == 0, published=index % 5 != 0)
    for index in range(1, 7):
        seed.share(seed.app("collaborator", f"Shared app {index:02d}", collaborative=index % 2 == 0), "owner")
    sheet.step("owner", f"Open {sheet.url('/')}: 24 owned and 6 shared apps; the page scrolls and every fifth app is a draft.")


def share_ready(seed: Seeder, sheet: Sheet) -> None:
    personal = seed.app("owner", "Reading list")
    collaborative = seed.app("owner", "Shared shopping list", collaborative=True)
    sheet.step("owner",
               f"Open {sheet.url(f'/apps/{collaborative}')} and use the Share panel: create a share link, send an email invite, revoke one.",
               f"Do the same for the personal app: {sheet.url(f'/apps/{personal}')}",
               f"Email invites go through Resend; invite {PERSONAS['collaborator'].email} so no real inbox is used.")
    sheet.step("collaborator", "Open a share link you created: you land in the app, and it is listed under 'Shared with you'.")


def invite_pending(seed: Seeder, sheet: Sheet) -> None:
    app = seed.app("owner", "Family chores", collaborative=True)
    link = seed.invite(app)
    addressed = seed.invite(app, email=PERSONAS["collaborator"].email)
    sheet.step("stranger", f"Open {sheet.url(f'/invitations/{addressed}')}: 'This invitation is unavailable' (addressed to someone else).")
    sheet.step("collaborator",
               f"Open {sheet.url(f'/invitations/{addressed}')}: you are taken into the app.",
               f"Open {sheet.url('/')}: 'Family chores' is under 'Shared with you'. Opening it shows no Share tab.")
    sheet.step("newbie", f"Open the anyone-with-the-link invite {sheet.url(f'/invitations/{link}')}: you are taken into the app.")
    sheet.step("owner", f"Open {sheet.url(f'/apps/{app}')} → Share: both invitations are now 'accepted'.")


def invite_dead(seed: Seeder, sheet: Sheet) -> None:
    app = seed.app("owner", "Book club", collaborative=True)
    expired = seed.invite(app, expired=True)
    revoked = seed.invite(app, status="revoked")
    accepted = seed.invite(app, status="accepted")
    sheet.step("collaborator",
               f"Expired: {sheet.url(f'/invitations/{expired}')}",
               f"Revoked: {sheet.url(f'/invitations/{revoked}')}",
               f"Already accepted: {sheet.url(f'/invitations/{accepted}')}",
               "Each shows 'This invitation is unavailable'.")
    sheet.step("owner", f"Open {sheet.url(f'/apps/{app}')} → Share: the list shows expired, revoked and accepted.")


def shared_with_me(seed: Seeder, sheet: Sheet) -> None:
    collaborative = seed.app("owner", "Office lunch orders", collaborative=True)
    personal = seed.app("owner", "Private journal")
    seed.share(collaborative, "collaborator")
    seed.share(personal, "collaborator")
    sheet.step("collaborator",
               f"Open {sheet.url('/')}: both apps are under 'Shared with you'; 'Your apps' is empty.",
               f"Collaborative: {sheet.url(f'/apps/{collaborative}')}. There is no Share tab, and data is shared with the owner.",
               f"Personal: {sheet.url(f'/apps/{personal}')}. Data is private to you.")
    sheet.step("owner", "Open the same two apps and compare the data you see.")
    sheet.step("stranger", f"Open {sheet.url(f'/apps/{collaborative}')}: not found, because you have no access.")


def reset_only(seed: Seeder, sheet: Sheet) -> None:
    print("Persona apps, instances and invitations removed.")


SCENARIOS: dict[str, tuple[str, Callable[[Seeder, Sheet], None]]] = {
    "first-login": ("Brand-new account with no platform user row", first_login),
    "empty": ("Signed-in user with no apps and nothing shared", empty),
    "owner-apps": ("Owner with published, collaborative, draft and long-named apps", owner_apps),
    "many-apps": ("Owner with enough owned and shared apps to scroll", many_apps),
    "share-ready": ("Owner ready to share apps from the Share panel", share_ready),
    "invite-pending": ("Pending link and email invitations to a collaborative app", invite_pending),
    "invite-dead": ("Expired, revoked and already-accepted invitations", invite_dead),
    "shared-with-me": ("Collaborator who already has shared apps", shared_with_me),
    "reset": ("Remove all persona data", reset_only),
}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("scenario", nargs="?", choices=SCENARIOS, help="scenario to seed")
    parser.add_argument("--list", action="store_true", help="list scenarios")
    parser.add_argument("--source-app", help="published app UUID whose live URL and Neon database fixtures borrow")
    args = parser.parse_args()

    if args.list or not args.scenario:
        width = max(map(len, SCENARIOS))
        for name, (description, _) in SCENARIOS.items():
            print(f"{name.ljust(width)}  {description}")
        return 0

    load_dotenv(ENV_FILE)
    try:
        database_url, clerk_secret = guarded_config()
        with httpx.Client(base_url=CLERK_API, headers={"Authorization": f"Bearer {clerk_secret}"}, timeout=30) as clerk:
            subs = {key: clerk_user_id(clerk, persona) for key, persona in PERSONAS.items()}
        with psycopg.connect(database_url) as connection:
            seeder = Seeder(connection, subs, args.source_app)
            seeder.reset()
            description, seed = SCENARIOS[args.scenario]
            sheet = Sheet(os.environ.get("WEBAPP_URL", "http://localhost:3000"))
            seed(seeder, sheet)
        if sheet.steps:
            sheet.print(description, seeder.warnings)
        return 0
    except (ScenarioFailure, httpx.HTTPError, psycopg.Error) as error:
        print(f"Scenario failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
