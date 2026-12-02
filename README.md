

Forkling is an opensource security focused build and run environment for vibe coded apps.

The goal of this project is to allow people to develop vibe coded apps in a business or secure environment.

Apps are built and run on a remote machine. All data access to and from apps is control by the security boundary **Bridge**.

Primary Concepts:

- Apps do not store their own **data**. Data access is controlled by the bridge. 
- All **integrations** access is controlled by the bridge.
- App builds are run in a microVM. 

The project believes that apps need two things primary things to be useful in a business context:

- Data storage
- Business data access

However they should not be assigned arbitrary ongoing access to these. In context of vibe coded applications, especially
by non-developers, the app should not be relied on to implement these correctly.

Monorepo:

| Service   | Purpose                                                | 
|-----------|--------------------------------------------------------|
| bridge    | a backend service managing data and integration access | 
| webapp    | control panel apps                                     | 
| worksapce | a server to build apps on and publish to cloud         | 
| mcp       | an MCP server                                          |

