# Project: Remote web dev and deploy MCP backend

The responsibility of the workspace service is to give tools to the MCP in order to create, modify and build vite projects. 


## Core Concept

Workspace service snapshots/copies source/ into the microVM.
MicroVM runs the Vite build.
Workspace service safely retrieves dist/.
It stores that as builds/43/.
It records build metadata.
It atomically switches current to builds/43.


## Tech Stack
- Python, FastAPI, SQLAlchemy 2.0, PostgreSQL

## Rules
- Repository and service **files** are UpperCamelCase: `UserRepository.py`, `SessionService.py`
- Class names match filenames
- **No numbered comments** (e.g. `# 1.`, `# 2.`) in code — the code should read clearly without step labels
- **One class per file** — don't put multiple classes in a single file
- **No single-line docstring blocks** — never use `"""xyz"""` as a section comment; use `#` comments or proper multi-line docstrings on methods
- **Always use `@staticmethod`** on methods that don't use `self`
- Never replace todo comments automatically confirm with the user

## IDs
- Use **UUID** for external identifiers, never internal int PKs of table. 
- Internal PKs are `BigInteger` auto-increment
- UUID column is separate, unique, server-default `gen_random_uuid()`

## Repositories
- All extend `BaseRepository` from `repositories/BaseRepository.py`
- `BaseRepository` is generic, scoped by `user_id`
- Methods use `uuid` - `_get_by_uuid`, `safe_get_by_uuid`, `update_by_uuid`, etc.

## Services
- All public DB methods use the `@transactional` decorator from `decorators/transactional.py`
- The decorator injects `db_session` as a kwarg — method signatures use `db_session: Session = None`
- Private helpers (called within a transaction) receive `db` as an explicit parameter
- Services do **not** accept a `db` session from callers — the decorator owns the session lifecycle

## Migrations
- SQL migration files live in `database/migrations/`
- Naming: `migration_N.sql` (sequential)
- Wrap in `begin; ... commit;` for transactional safety
- Use `if not exists` / `do $$ ... end $$` guards for idempotency

