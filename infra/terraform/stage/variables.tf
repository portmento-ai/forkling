variable "aws_region" {
  type    = string
  default = "ap-southeast-2"
}
variable "aws_profile" {
  description = "Local AWS CLI profile used by Terraform. CI uses its assumed role instead."
  type        = string
  default     = "portmento"
}
variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}
