class BuildRunnerFactory:
    @staticmethod
    def create(config):
        if config.build_target == "smol":
            from workspace.runners.SmolBuildRunner import SmolBuildRunner
            return SmolBuildRunner(config)
        if config.build_target == "lambda_microvm":
            from workspace.runners.LambdaMicroVmBuildRunner import LambdaMicroVmBuildRunner
            return LambdaMicroVmBuildRunner(config)
        raise ValueError(f"Unsupported build target: {config.build_target}")
