from pathlib import Path
from types import SimpleNamespace

from workspace.runners.LambdaMicroVmBuildRunner import LambdaMicroVmBuildRunner


def test_lambda_microvm_runner_uses_ephemeral_microvm_and_presigned_artifacts(tmp_path, monkeypatch):
    config = SimpleNamespace(
        lambda_microvm_region="ap-southeast-2",
        lambda_microvm_image_arn="arn:aws:lambda:ap-southeast-2:123:microvm-image:build-server",
        lambda_microvm_artifact_bucket="build-artifacts",
        lambda_microvm_port=8080,
        build_timeout=300,
        max_source_bytes=1024,
        max_dist_bytes=2048,
        max_files=10,
    )
    state = {"run_request": None, "terminated": [], "uploaded": [], "deleted": []}
    microvms = SimpleNamespace(
        run_microvm=lambda **request: state.update(run_request=request) or {"microvmId": "mvm-test", "endpoint": "mvm-test.example"},
        get_microvm=lambda **_: {"state": "RUNNING"},
        create_microvm_auth_token=lambda **_: {"authToken": {"X-aws-proxy-auth": "test-token"}},
        terminate_microvm=lambda **request: state["terminated"].append(request["microvmIdentifier"]),
    )
    s3 = SimpleNamespace(
        upload_file=lambda filename, bucket, key: state["uploaded"].append((filename, bucket, key)),
        generate_presigned_url=lambda operation, Params, ExpiresIn: f"https://builds.example/{operation}/{Params['Key']}?expires={ExpiresIn}",
        download_file=lambda bucket, key, filename: Path(filename).write_bytes(b"artifact"),
        delete_objects=lambda **request: state["deleted"].extend(item["Key"] for item in request["Delete"]["Objects"]),
    )
    runner = LambdaMicroVmBuildRunner(config, microvm_client=microvms, s3_client=s3)
    monkeypatch.setattr(runner, "_submit_build", lambda *_: "vite build passed")
    source = tmp_path / "source.tar"
    source.write_bytes(b"source")

    artifact, logs = runner.run(source, tmp_path)

    assert artifact == b"artifact"
    assert logs == "vite build passed"
    assert state["run_request"]["imageIdentifier"] == config.lambda_microvm_image_arn
    assert state["run_request"]["maximumDurationInSeconds"] == 420
    assert state["terminated"] == ["mvm-test"]
    assert len(state["uploaded"]) == 1
    assert len(state["deleted"]) == 2
