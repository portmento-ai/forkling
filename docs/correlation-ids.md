# Correlation IDs

Forkling uses `X-Correlation-ID` to connect a request across Webapp, MCP, Workspace, Bridge, and build runners. It is a lightweight diagnostic identifier, not an authorization credential. The implementation lives in `packages/correlation` so the Python services share one contract.

At HTTP ingress, each service accepts an existing ID only when it is 8–128 characters and contains safe trace characters (`A-Z`, `a-z`, `0-9`, `.`, `_`, `:`, `-`). Missing or invalid values are replaced with a generated UUID. The resulting ID is returned in the response header.

Services automatically add the current ID to their application log context. Outbound HTTP calls preserve it, including Workspace-to-Bridge requests, MCP proxy calls, Bridge-to-Neon calls, and Lambda MicroVM build submissions. Smol build workers receive it through `FORKLING_CORRELATION_ID`.

When a build fails, its stored error includes the correlation ID. Webapp bridge route errors also return `correlation_id` in the JSON body. Search the developer log panel for that value to follow the request across service logs.

Do not use correlation IDs for access control, user identity, or sensitive data. The format validation is deliberately bounded so untrusted clients cannot inject arbitrary log content or oversized values. A future OpenTelemetry rollout can map this ID to W3C `traceparent` without changing the current troubleshooting workflow.
