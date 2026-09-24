# App forking

Forking creates a separately owned app, copies its editable source, provisions
a fresh database, and applies `forkling/migrations/*.sql` in filename order.
Those files are the canonical database schema. Forkling never infers a fork
schema from a live database. Rows, integration grants, connections, build
history and Cloudflare deployments are not copied.

Migration files must be named `001_initial.sql`, `002_add_tasks.sql`, and so
on. Each file runs in a database transaction. The database provider, Workspace
control plane and Cloudflare deployment cannot form one distributed transaction,
so a later deployment failure may leave an unpublished fork for recovery.
