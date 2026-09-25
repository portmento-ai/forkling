#!/usr/bin/env bash
set -euo pipefail

# Terraform owns the cluster and dependencies; this script owns task definitions
# and services. Never use the latest task revision as a deployment template.
stage_prefix="stage-web-vibe"
account_id="$(aws sts get-caller-identity --query Account --output text)"
registry="${account_id}.dkr.ecr.${AWS_REGION}.amazonaws.com"
work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT

lookup_one() {
  local value
  value="$(aws "$@" --output text)"
  if [[ -z "$value" || "$value" == "None" || "$value" == *$'\t'* ]]; then
    echo "Expected one AWS resource from: aws $*" >&2
    exit 1
  fi
  printf '%s' "$value"
}

bridge_ip="$(lookup_one ec2 describe-instances --filters "Name=tag:Name,Values=${stage_prefix}-bridge" 'Name=instance-state-name,Values=running' --query 'Reservations[].Instances[].PrivateIpAddress')"
workspace_bucket="$(lookup_one s3api list-buckets --query "Buckets[?starts_with(Name, '${stage_prefix}-builds-')].Name | [0]")"
efs_id="$(lookup_one efs describe-file-systems --query "FileSystems[?Name=='${stage_prefix}-workspace'].FileSystemId | [0]")"
efs_access_point="$(lookup_one efs describe-access-points --file-system-id "$efs_id" --query 'AccessPoints[0].AccessPointId')"
workspace_secret="$(lookup_one secretsmanager describe-secret --secret-id "${stage_prefix}-workspace" --query ARN)"
mcp_secret="$(lookup_one secretsmanager describe-secret --secret-id "${stage_prefix}-mcp" --query ARN)"
bridge_secret="$(lookup_one secretsmanager describe-secret --secret-id "${stage_prefix}-bridge" --query ARN)"
task_security_group="$(lookup_one ec2 describe-security-groups --filters "Name=group-name,Values=${stage_prefix}-tasks" --query 'SecurityGroups[].GroupId')"
subnets="$(aws ec2 describe-subnets --filters "Name=tag:Name,Values=${stage_prefix}-public-*" --query 'Subnets[].SubnetId' --output json)"
if [[ "$(jq 'length' <<< "$subnets")" -lt 2 ]]; then
  echo "Expected at least two stage public subnets" >&2
  exit 1
fi
workspace_registry="$(lookup_one servicediscovery list-services --query "Services[?Name=='workspace'].Arn | [0]")"
mcp_target_group="$(lookup_one elbv2 describe-target-groups --names "${stage_prefix}-mcp" --query 'TargetGroups[0].TargetGroupArn')"
bridge_target_group="$(lookup_one elbv2 describe-target-groups --names "${stage_prefix}-bridge" --query 'TargetGroups[0].TargetGroupArn')"

deploy() {
  local service="$1" image_digest image task_definition_arn status
  if [[ "${RENDER_ONLY:-0}" == "1" ]]; then
    image_digest="sha256:$(printf '0%.0s' {1..64})"
  else
    image_digest="$(lookup_one ecr describe-images --repository-name "${stage_prefix}-${service}" --image-ids "imageTag=${IMAGE_TAG}" --query 'imageDetails[0].imageDigest')"
  fi
  image="${registry}/${stage_prefix}-${service}@${image_digest}"

  jq -n \
    --arg service "$service" --arg prefix "$stage_prefix" --arg image "$image" \
    --arg region "$AWS_REGION" --arg account "$account_id" \
    --arg bridgeIp "$bridge_ip" --arg bucket "$workspace_bucket" \
    --arg efsId "$efs_id" --arg efsAccessPoint "$efs_access_point" \
    --arg workspaceSecret "$workspace_secret" --arg mcpSecret "$mcp_secret" \
    --arg bridgeSecret "$bridge_secret" '
    def secret_entries($arn; $keys):
      $keys | map({name: ., valueFrom: ($arn + ":" + . + "::")});
    def logs:
      {logDriver: "awslogs", options: {
        "awslogs-group": ("/ecs/" + $prefix + "-" + $service),
        "awslogs-region": $region,
        "awslogs-stream-prefix": "ecs"
      }};
    {
      family: ($prefix + "-" + $service),
      executionRoleArn: ("arn:aws:iam::" + $account + ":role/" + $prefix + "-ecs-execution"),
      requiresCompatibilities: (if $service == "bridge" then ["EC2"] else ["FARGATE"] end),
      networkMode: (if $service == "bridge" then "bridge" else "awsvpc" end),
      cpu: (if $service == "workspace" then "1024" else "512" end),
      memory: (if $service == "workspace" then "2048" else "1024" end),
      containerDefinitions: [
        if $service == "workspace" then {
          name: $service, image: $image, essential: true,
          portMappings: [{containerPort: 8004, hostPort: 8004, protocol: "tcp"}],
          mountPoints: [{sourceVolume: "workspace", containerPath: "/data/projects"}],
          environment: [
            {name: "WORKSPACE_ROOT", value: "/data/projects"},
            {name: "WORKSPACE_PUBLISH_DESTINATION", value: "cloudflare"},
            {name: "WORKSPACE_PUBLISHED_BUILDS_BUCKET", value: $bucket},
            {name: "WORKSPACE_PUBLISHED_BUILDS_PREFIX", value: "apps"},
            {name: "BRIDGE_URL", value: ("http://" + $bridgeIp + ":8010")}
          ],
          secrets: (
            secret_entries($workspaceSecret; ["WORKSPACE_API_TOKEN", "WORKSPACE_PUBLIC_BASE_URL", "SMOL_TARGET", "SMOL_CLOUD_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_WORKERS_SUBDOMAIN", "db_user", "db_password", "db_host", "db_port", "db_name", "db_sslmode"])
            + secret_entries($bridgeSecret; ["BRIDGE_API_TOKEN"])
          ),
          logConfiguration: logs
        } elif $service == "mcp" then {
          name: $service, image: $image, essential: true,
          portMappings: [{containerPort: 8001, hostPort: 8001, protocol: "tcp"}],
          environment: [
            {name: "MCP_HOST", value: "0.0.0.0"},
            {name: "MCP_PORT", value: "8001"},
            {name: "MCP_WORKSPACE_URL", value: ("http://workspace." + $prefix + ".local:8004")},
            {name: "MCP_SQLITE_MANAGER_URL", value: ("http://" + $bridgeIp + ":8010")}
          ],
          secrets: (
            secret_entries($mcpSecret; ["WORKSPACE_API_TOKEN", "MCP_OAUTH_ISSUER_URL", "MCP_OAUTH_JWKS_URL", "MCP_OAUTH_RESOURCE_URL", "db_user", "db_password", "db_host", "db_port", "db_name"])
            + secret_entries($bridgeSecret; ["BRIDGE_API_TOKEN"])
          ),
          logConfiguration: logs
        } else {
          name: $service, image: $image, essential: true, user: "10003", stopTimeout: 60,
          portMappings: [{containerPort: 8010, hostPort: 8010, protocol: "tcp"}],
          mountPoints: [{sourceVolume: "sqlite", containerPath: "/data/sqlite"}],
          secrets: secret_entries($bridgeSecret; ["BRIDGE_API_TOKEN", "NEON_API_KEY", "NEON_REGION_ID"]),
          logConfiguration: logs
        } end
      ]
    }
    + (if $service == "workspace" then {
        taskRoleArn: ("arn:aws:iam::" + $account + ":role/" + $prefix + "-workspace-task"),
        runtimePlatform: {cpuArchitecture: "X86_64", operatingSystemFamily: "LINUX"},
        volumes: [{name: "workspace", efsVolumeConfiguration: {
          fileSystemId: $efsId, rootDirectory: "/", transitEncryption: "ENABLED",
          authorizationConfig: {accessPointId: $efsAccessPoint, iam: "DISABLED"}
        }}]
      } elif $service == "mcp" then {
        taskRoleArn: ("arn:aws:iam::" + $account + ":role/" + $prefix + "-mcp-task"),
        runtimePlatform: {cpuArchitecture: "X86_64", operatingSystemFamily: "LINUX"}
      } else {
        volumes: [{name: "sqlite", host: {sourcePath: "/mnt/forkling-sqlite"}}]
      } end)
  ' > "$work_dir/task-definition.json"

  if [[ "${RENDER_ONLY:-0}" == "1" ]]; then
    jq -e --arg service "$service" '.family == ("stage-web-vibe-" + $service) and (.containerDefinitions | length == 1)' "$work_dir/task-definition.json" >/dev/null
    echo "Rendered $service task definition"
    return
  fi

  task_definition_arn="$(aws ecs register-task-definition --cli-input-json "file://$work_dir/task-definition.json" --query 'taskDefinition.taskDefinitionArn' --output text)"
  status="$(aws ecs describe-services --cluster "$ECS_CLUSTER" --services "$service" --query 'services[0].status' --output text)"

  if [[ "$status" == "ACTIVE" ]]; then
    aws ecs update-service --cluster "$ECS_CLUSTER" --service "$service" --task-definition "$task_definition_arn" --desired-count 1 --force-new-deployment >/dev/null
  elif [[ "$status" == "None" ]]; then
    jq -n \
      --arg cluster "$ECS_CLUSTER" --arg service "$service" \
      --arg taskDefinition "$task_definition_arn" --arg taskSecurityGroup "$task_security_group" \
      --arg workspaceRegistry "$workspace_registry" --arg mcpTargetGroup "$mcp_target_group" \
      --arg bridgeTargetGroup "$bridge_target_group" --argjson subnets "$subnets" '
      {
        cluster: $cluster, serviceName: $service, taskDefinition: $taskDefinition,
        desiredCount: 1,
        launchType: (if $service == "bridge" then "EC2" else "FARGATE" end),
        deploymentConfiguration: {
          minimumHealthyPercent: (if $service == "bridge" then 0 else 100 end),
          maximumPercent: (if $service == "bridge" then 100 else 200 end),
          deploymentCircuitBreaker: {enable: true, rollback: true}
        }
      }
      + (if $service == "bridge" then {
          loadBalancers: [{targetGroupArn: $bridgeTargetGroup, containerName: "bridge", containerPort: 8010}]
        } else {
          platformVersion: "1.4.0",
          networkConfiguration: {awsvpcConfiguration: {
            subnets: $subnets, securityGroups: [$taskSecurityGroup], assignPublicIp: "ENABLED"
          }}
        } end)
      + (if $service == "workspace" then {
          serviceRegistries: [{registryArn: $workspaceRegistry}]
        } elif $service == "mcp" then {
          loadBalancers: [{targetGroupArn: $mcpTargetGroup, containerName: "mcp", containerPort: 8001}]
        } else {} end)
    ' > "$work_dir/service.json"
    aws ecs create-service --cli-input-json "file://$work_dir/service.json" >/dev/null
  else
    echo "Unexpected ECS service status for $service: $status" >&2
    exit 1
  fi

  aws ecs wait services-stable --cluster "$ECS_CLUSTER" --services "$service"
  echo "Deployed $service with $task_definition_arn"
}

deploy workspace
deploy mcp
deploy bridge
