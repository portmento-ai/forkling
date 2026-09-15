from types import SimpleNamespace
from unittest.mock import Mock

from workspace.services.PublishedBuildStore import PublishedBuildStore


def test_publish_and_activate_current_s3_prefix(tmp_path, monkeypatch):
    artifact = tmp_path / "artifact"
    (artifact / "assets").mkdir(parents=True)
    (artifact / "index.html").write_text("index")
    (artifact / "assets" / "app.js").write_text("app")

    client = Mock()
    paginator = Mock()
    paginator.paginate.side_effect = [
        [{"Contents": [{"Key": "apps/app/builds/4/index.html"}, {"Key": "apps/app/builds/4/assets/app.js"}]}],
        [{"Contents": [{"Key": "apps/app/current/old.js"}]}],
    ]
    client.get_paginator.return_value = paginator
    monkeypatch.setattr("workspace.services.PublishedBuildStore.boto3.client", lambda *_args, **_kwargs: client)
    store = PublishedBuildStore(SimpleNamespace(published_builds_bucket="builds", published_builds_prefix="apps"))

    store.publish("app", 4, artifact)
    store.activate("app", 4)

    assert client.upload_file.call_count == 2
    copied_keys = [call.kwargs["Key"] for call in client.copy_object.call_args_list]
    assert copied_keys == ["apps/app/current/assets/app.js", "apps/app/current/index.html"]
    client.delete_object.assert_called_once_with(Bucket="builds", Key="apps/app/current/old.js")
