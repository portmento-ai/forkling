from workspace.services.BuildDestination import LocalBuildDestination
from workspace.services.CloudflareWorkersDestination import CloudflareWorkersDestination
from workspace.services.PublishedBuildStore import PublishedBuildStore


def create_build_destination(config):
    if config.publish_destination == "cloudflare":
        return CloudflareWorkersDestination(config)
    if config.publish_destination == "s3" and config.published_builds_bucket:
        return PublishedBuildStore(config)
    return LocalBuildDestination(config.root.resolve(), config.public_base_url)
