# Local Compose logs

Start the development stack from the repository root:

```bash
docker compose up --build
```

Follow recent logs from all services in another terminal:

```bash
docker compose logs --follow --tail=300 --timestamps --no-color
```

Append a service name to view its logs, for example:

```bash
docker compose logs --follow --tail=300 --timestamps --no-color workspace
```

Use the correlation IDs printed by the scenario and UAT runners to find related requests in the logs.
