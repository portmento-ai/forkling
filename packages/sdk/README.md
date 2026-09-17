# @forkling/sdk

Framework-independent client SDK for generated Forkling applications.

```ts
import { createDb, functions, integrations } from "@forkling/sdk";

const db = createDb();
const result = await db.execute("select * from tasks where id = :id", { id: 1 });

const message = await integrations.execute("slack", "send_message", {
  channel: "C123",
  text: "Hello from Forkling",
});
```

Forkling's trusted parent transfers a `MessagePort` once using a
`forkling:bridge:connect` browser message. The SDK automatically accepts that
port on import and uses it for all subsequent Bridge requests. Generated apps
never receive an app ID, user ID, credential, or backend URL.

`integrations.execute()` remains pending while Forkling obtains an account
connection or app-specific permission in its trusted parent UI. The generated
app sees only the final result or a structured Bridge error.
