import pytest
from pymongo.errors import OperationFailure

from api.repository import Repository


def fail_with(monkeypatch, code):
    def plots(self):
        raise OperationFailure("simulated", code)

    monkeypatch.setattr(Repository, "plots", plots)


def test_a_shard_without_a_primary_gives_503(api, monkeypatch):
    fail_with(monkeypatch, 133)
    answer = api.get("/plots")
    assert answer.status_code == 503
    assert "unavailable" in answer.json()["detail"]


def test_other_mongodb_errors_are_not_hidden(api, monkeypatch):
    fail_with(monkeypatch, 2)
    with pytest.raises(OperationFailure):
        api.get("/plots")
