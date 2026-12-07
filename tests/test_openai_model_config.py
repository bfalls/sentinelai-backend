import logging
from unittest.mock import Mock

import pytest
from botocore.exceptions import ClientError, EndpointConnectionError
from fastapi.testclient import TestClient

from app import config, main


@pytest.mark.parametrize(
    ("parameter_value", "environment_model", "expected_model", "expected_source"),
    [
        ("gpt-6-luna", "gpt-4o-mini", "gpt-6-luna", "SSM Parameter Store (/sentinel/openai/model)"),
        ("  ", "gpt-4o-mini", "gpt-4o-mini", "OPENAI_MODEL"),
        (ClientError({"Error": {"Code": "ParameterNotFound"}}, "GetParameter"),
         "gpt-4o-mini", "gpt-4o-mini", "OPENAI_MODEL"),
        (EndpointConnectionError(endpoint_url="https://ssm.example.invalid"),
         None, "gpt-6-luna", "built-in default"),
    ],
)
def test_openai_model_loads_once_at_startup(
    monkeypatch, caplog, parameter_value, environment_model, expected_model, expected_source
):
    ssm = Mock()
    if isinstance(parameter_value, Exception):
        ssm.get_parameter.side_effect = parameter_value
    else:
        ssm.get_parameter.return_value = {"Parameter": {"Type": "String", "Value": parameter_value}}
    if environment_model is None:
        monkeypatch.delenv("OPENAI_MODEL", raising=False)
    else:
        monkeypatch.setenv("OPENAI_MODEL", environment_model)
    monkeypatch.setattr(config, "_ssm_client", ssm)
    monkeypatch.setattr(config.settings, "openai_model", config.settings.openai_model)
    monkeypatch.setattr(config.settings, "aprs_enabled", False)
    monkeypatch.setattr(main, "init_db", lambda: None)
    caplog.set_level(logging.INFO, logger="sentinelai.config")

    with TestClient(main.app) as client:
        assert client.get("/healthz").status_code == 200
        ssm.get_parameter.return_value = {"Parameter": {"Type": "String", "Value": "changed"}}
        assert client.get("/healthz").status_code == 200
        assert config.settings.openai_model == expected_model

    ssm.get_parameter.assert_called_once_with(Name="/sentinel/openai/model")
    assert f"OpenAI model={expected_model} source={expected_source}" in caplog.messages
