# Existing ECS services and task definitions continue running. GitHub Actions
# owns their revisions and deployments after this state-only handoff.
removed {
  from = aws_ecs_task_definition.workspace
  lifecycle { destroy = false }
}

removed {
  from = aws_ecs_task_definition.mcp
  lifecycle { destroy = false }
}

removed {
  from = aws_ecs_task_definition.bridge
  lifecycle { destroy = false }
}

removed {
  from = aws_ecs_service.workspace
  lifecycle { destroy = false }
}

removed {
  from = aws_ecs_service.mcp
  lifecycle { destroy = false }
}

removed {
  from = aws_ecs_service.bridge
  lifecycle { destroy = false }
}
