from api.health import describe_cluster


def host(name, ok=True, primary=False, secondary=False):
    return {"addr": f"{name}:27017", "ok": ok, "ismaster": primary, "secondary": secondary}


def test_health(api):
    answer = api.get("/health")
    assert answer.status_code == 200
    assert answer.json()["databases"] == {"mongodb": "up", "neo4j": "up", "redis": "up"}


def test_cluster_shows_the_role_of_every_member():
    cluster = describe_cluster(
        {
            "shard1": {
                "hosts": [
                    host("shard1c", secondary=True),
                    host("shard1a", ok=False),
                    host("shard1b", primary=True),
                ]
            },
            "config": {"hosts": [host("config1", primary=True)]},
            "shard2": {"hosts": [host("shard2a")]},
        }
    )
    assert cluster.config.members[0].role == "primary"
    assert [s.name for s in cluster.shards] == ["shard1", "shard2"]
    assert {m.name: m.role for m in cluster.shards[0].members} == {
        "shard1a": "down",
        "shard1b": "primary",
        "shard1c": "secondary",
    }
    assert cluster.shards[1].members[0].role == "starting"
