# Local Compose log console

The standalone Vite and React developer app in [`dev-panel/`](../dev-panel/README.md) provides a Vercel-inspired log console. It reads services from the repository's top-level `docker-compose.yml` and streams `docker compose logs --follow --tail=300 --timestamps --no-color` through its small Node server.

Start the Compose stack and dev panel in separate terminals:

```bash
docker compose up --build
cd dev-panel && npm run dev
```

Then open <http://127.0.0.1:3001>. The console supports all services or one service, free text search, log level filtering, reconnect, and downloading the visible lines. It follows new output only when the viewer is at the bottom; manual scroll-up preserves the current position, and the toolbar can pause or resume auto-scroll. Choosing a service jumps to its newest log line. Compose services with profiles are included when listing and streaming.

The server binds only to `127.0.0.1` and verifies the socket is loopback. It invokes the local Docker CLI directly, so the panel must run on the host where Docker Desktop is available. The service API never accepts a command or file path from the browser; the optional `DEV_COMPOSE_FILE` environment variable selects a Compose file. By default it reads the repository's root `docker-compose.yml`.

The log stream uses Server-Sent Events. Disconnecting the page terminates its `docker compose logs` process. The endpoint keeps the newest 300 lines on initial connection and caps the browser's in-memory view at 2,000 lines. Logs may contain values emitted by the services, so this console is intended for local development.
