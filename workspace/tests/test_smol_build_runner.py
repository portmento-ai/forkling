from unittest.mock import patch

from workspace.runners.SmolBuildRunner import LATENCY_SAMPLE_RATE, should_sample_latency


def test_smol_latency_sampling_rate_is_twenty_five_percent():
    assert LATENCY_SAMPLE_RATE == 0.25


def test_smol_latency_sampling_uses_random():
    with patch("workspace.runners.SmolBuildRunner.random.random", return_value=0.249):
        assert should_sample_latency()

    with patch("workspace.runners.SmolBuildRunner.random.random", return_value=0.25):
        assert not should_sample_latency()
