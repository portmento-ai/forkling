# App forking

Forking creates a separately owned app, copies its editable source, and clones
only database schema. Rows, integration grants, connections, build history and
Cloudflare deployments are not copied. The fork is built and activated into a
new Cloudflare Worker derived from its new app UUID.

Bridge clones SQLite DDL in one SQLite transaction. PostgreSQL uses
`pg_dump --schema-only` and `psql --single-transaction`, preserving DDL without
copying rows. Those steps are atomic per database; the source, control plane,
Neon and Cloudflare workflow uses compensation and never returns a live URL
until the fork build and Worker activation succeed.
