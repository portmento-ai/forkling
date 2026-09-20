# @forkling/sdk

Framework-independent client SDK for generated Forkling applications.

```ts
import { createDb, functions, integrations, waitForForklingBridge } from "@forkling/sdk";

type Database = {
  tasks: { id: number; title: string };
};

await waitForForklingBridge();
const db = createDb<Database>();
const tasks = await db.selectFrom("tasks").selectAll().execute();

const message = await integrations.execute("slack", "send_message", {
  channel: "C123",
  text: "Hello from Forkling",
});
```

On import, the SDK announces `forkling:bridge:ready` until Forkling's trusted
parent transfers a `MessagePort` using `forkling:bridge:connect`. The SDK
acknowledges the session over that port with `forkling:bridge:connected` before
using it for Bridge requests. A reload or connection timeout replaces the old
session cleanly. Generated apps never receive an app ID, user ID, credential,
or backend URL.

`integrations.execute()` remains pending while Forkling obtains an account
connection or app-specific permission in its trusted parent UI. The generated
app sees only the final result or a structured Bridge error.


`createDb()` returns Kysely after `waitForForklingBridge()` resolves. Forkling chooses SQLite for personal apps and
PostgreSQL for collaborative apps through the trusted parent-to-iframe bootstrap;
generated code never receives database credentials or chooses the dialect.
Database query routing and transactions are not available yet.
