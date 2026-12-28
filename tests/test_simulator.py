import csv

from simulator.main import WEATHER_FILE, Plot


def simulate(seed, hours=48):
    with WEATHER_FILE.open(encoding="utf-8", newline="") as file:
        weather = list(csv.DictReader(file))[:hours]
    plot = Plot(1, seed)
    return [plot.read(row) for row in weather]


def test_same_seed_gives_the_same_readings():
    assert simulate(42) == simulate(42)
    assert simulate(42) != simulate(7)


def test_api_accepts_simulated_readings(api):
    for reading in simulate(42):
        assert api.post("/measurements", json=reading).status_code == 201
