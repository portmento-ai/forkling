This is a mono epo project for Forkling, an execution environment with a security and capabilities boundary 
for apps that can be shared.


The services.

- /workspace service hosts a remote build environment
- Users can create vite projects that are built on a cloud instance
- When ready to push these are deployed to cloudflare workers.
- /mcp project exposes the workspace service
- The /webapp project (Nextjs) contains the security and capabilities boundary and runs the apps
  embedded in iframes.
- Apps that use DB and integrations are not currently usable without being run in webapp.
- /bridge provides backend services for providing database creation and access services. 