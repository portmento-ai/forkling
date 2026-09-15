# Serving published UserApps

The ECS Nginx container synchronizes the private S3
`apps/<app_id>/current/` prefixes into `/srv/apps/<app_id>/current/` every five
seconds. It serves them at `http://HOST/<app_id>/` and has no access to EFS or
the workspace source tree.

The task role can read only current build objects. The workspace task uploads
every successful revision to `builds/<revision>/` and copies the selected one
to `current/` during activation.
