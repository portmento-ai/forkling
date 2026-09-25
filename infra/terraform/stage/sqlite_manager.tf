data "aws_secretsmanager_secret" "bridge_config" {
  name = "stage-web-vibe-bridge"
}

data "aws_ssm_parameter" "ecs_optimized_al2023" {
  name = "/aws/service/ecs/optimized-ami/amazon-linux-2023/recommended/image_id"
}

resource "aws_security_group" "bridge_host" {
  name   = "${local.name}-bridge-host"
  vpc_id = aws_vpc.main.id

  ingress {
    from_port       = 8010
    to_port         = 8010
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id, aws_security_group.tasks.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_iam_role" "bridge_instance" {
  name               = "${local.name}-bridge-instance"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy_attachment" "bridge_instance_ecs" {
  role       = aws_iam_role.bridge_instance.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonEC2ContainerServiceforEC2Role"
}

resource "aws_iam_instance_profile" "bridge_instance" {
  name = "${local.name}-bridge-instance"
  role = aws_iam_role.bridge_instance.name
}

resource "aws_instance" "bridge" {
  ami                    = data.aws_ssm_parameter.ecs_optimized_al2023.value
  instance_type          = "t3.medium"
  subnet_id              = values(aws_subnet.public)[0].id
  vpc_security_group_ids = [aws_security_group.bridge_host.id]
  iam_instance_profile   = aws_iam_instance_profile.bridge_instance.name
  user_data = templatefile("${path.module}/templates/bridge-user-data.sh.tftpl", {
    cluster_name = aws_ecs_cluster.main.name
  })

  tags = merge(local.tags, { Name = "${local.name}-bridge" })

  depends_on = [aws_iam_role_policy_attachment.bridge_instance_ecs]

  # Roll the host AMI deliberately; a changing SSM recommendation must not
  # replace the EC2 host and its attached SQLite data volume during apply.
  lifecycle {
    ignore_changes = [ami]
  }
}

resource "aws_ebs_volume" "bridge_sqlite" {
  availability_zone = aws_instance.bridge.availability_zone
  size              = 20
  type              = "gp3"
  encrypted         = true
  final_snapshot    = true
  tags              = merge(local.tags, { Name = "${local.name}-bridge-sqlite" })
}

resource "aws_volume_attachment" "bridge_sqlite" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.bridge_sqlite.id
  instance_id = aws_instance.bridge.id
}

resource "aws_lb_target_group" "bridge" {
  name        = "${local.name}-bridge"
  port        = 8010
  protocol    = "HTTP"
  target_type = "instance"
  vpc_id      = aws_vpc.main.id

  health_check {
    path    = "/internal/sqlite/health"
    matcher = "200"
  }
}

resource "aws_lb_listener_rule" "bridge" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 20

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.bridge.arn
  }

  condition {
    path_pattern { values = ["/internal/sqlite", "/internal/sqlite/*", "/internal/postgres", "/internal/postgres/*"] }
  }
}

resource "aws_lb_listener_rule" "bridge_https" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 20

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.bridge.arn
  }

  condition {
    path_pattern { values = ["/internal/sqlite", "/internal/sqlite/*", "/internal/postgres", "/internal/postgres/*"] }
  }
}
