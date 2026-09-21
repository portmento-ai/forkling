# Forkling Dev Panel

Standalone Vite and React console for Docker Compose logs. It lives outside the Next.js webapp and listens only on loopback.

```bash
docker compose up --build
cd dev-panel
npm run dev
```

Open <http://127.0.0.1:3001>. The panel streams every service once and filters locally, so service selection is instant and service state is retained. It follows new lines only while the view is at the bottom; scrolling up preserves your place. Use **Pause auto-scroll** to stop following new output, **Hide health checks** to filter probe traffic, and select a service to jump to its newest line.

Set `DEV_PANEL_PORT` to change the production port, `DEV_PANEL_API_PORT` to change the development API port, or `DEV_COMPOSE_FILE` to point at another Compose file. The default Compose file is the repository root's `docker-compose.yml`. Docker Compose profile services are included.

The app uses only Node's built-in modules and the local Docker CLI. It checks that connections come from a loopback address and binds its HTTP server to `127.0.0.1`. Log output can contain sensitive values printed by services; keep the panel local.
