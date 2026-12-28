"""Simulate hourly IoT readings for pomegranate plots.

Temperature, humidity and rainfall replay real Gabes weather with random
variation. Soil moisture and salinity are calculated from a simple water and
salt balance, so they react to heat, rain and irrigation.

Examples:
  uv run python src/simulator/main.py --start 2024-07-01 --hours 48
  uv run python src/simulator/main.py --start 2025-04-15 --hours 28 --send
"""

import argparse
import csv
import json
import os
import random
import sys
import time
from pathlib import Path

import requests
from dotenv import load_dotenv

WEATHER_FILE = Path(__file__).resolve().parents[2] / "data/raw/gabes_weather_2023_2025.csv"
REGION = "Gabes"

# Soil water limits (% volume), centred on published values for sandy soil in
# southeastern Tunisia: field capacity 17.9-18.8, wilting point 4.3-6.6.
FIELD_CAPACITY = (17.9, 18.8)
WILTING_POINT = (4.3, 6.6)

# Project assumptions, not measured values.
ROOT_DEPTH_MM = 600
IRRIGATION_TRIGGER = (0.70, 0.85)  # irrigate below this share of field capacity
IRRIGATION_HOUR = 5  # UTC
IRRIGATION_WATER_EC = (2.5, 3.5)  # dS/m
LEACHING_FRACTION = 0.35  # share of irrigation water that drains and removes salt


def clamp(value, low, high):
    return max(low, min(high, value))


class Plot:
    """One plot, with its own soil, microclimate and sensor."""

    def __init__(self, number, seed):
        self.plot_id = f"P{number:03d}"
        self.rng = random.Random(f"{seed}-{self.plot_id}")
        uniform = self.rng.uniform

        # Fixed differences between plots.
        self.temperature_offset = uniform(-1, 1)
        self.humidity_offset = uniform(-4, 4)
        self.water_loss_factor = uniform(0.85, 1.15)
        self.field_capacity = uniform(*FIELD_CAPACITY)
        self.wilting_point = uniform(*WILTING_POINT)
        self.trigger = uniform(*IRRIGATION_TRIGGER) * self.field_capacity
        self.water_ec = uniform(*IRRIGATION_WATER_EC)

        # Current state of the root zone. Salt is stored as EC x mm of water.
        self.capacity_mm = self.to_mm(self.field_capacity)
        self.water_mm = self.to_mm(uniform(self.trigger, self.field_capacity))
        self.salt = self.water_mm * self.water_ec / LEACHING_FRACTION

    @staticmethod
    def to_mm(percent):
        return percent / 100 * ROOT_DEPTH_MM

    def add_water(self, amount_mm, ec):
        """Add water; anything above field capacity drains and takes salt with it."""
        self.water_mm += amount_mm
        self.salt += amount_mm * ec
        if self.water_mm > self.capacity_mm:
            self.salt *= self.capacity_mm / self.water_mm
            self.water_mm = self.capacity_mm

    def read(self, weather):
        gauss = self.rng.gauss
        temperature = float(weather["air_temperature_c"]) + self.temperature_offset + gauss(0, 0.4)
        humidity = clamp(
            float(weather["air_humidity_pct"]) + self.humidity_offset + gauss(0, 2), 0, 100
        )
        rainfall = float(weather["rainfall_mm"]) * self.rng.uniform(0.7, 1.3)

        # Hot, dry air removes more water from the soil.
        loss_mm = 0.4 * max(0, (temperature - 5) / 20) * (1 - humidity / 100)
        self.water_mm = max(
            self.to_mm(self.wilting_point), self.water_mm - loss_mm * self.water_loss_factor
        )
        self.add_water(rainfall, ec=0)

        hour = int(weather["timestamp"][11:13])
        if hour == IRRIGATION_HOUR and self.water_mm < self.to_mm(self.trigger):
            deficit = self.capacity_mm - self.water_mm
            self.add_water(deficit / (1 - LEACHING_FRACTION), self.water_ec)

        moisture = self.water_mm / ROOT_DEPTH_MM * 100
        # Saturated-paste EC is roughly half the EC of the soil water.
        salinity = self.salt / self.water_mm / 2

        return {
            "plot_id": self.plot_id,
            "region": REGION,
            "sensor_id": f"S-{self.plot_id}-01",
            "timestamp": weather["timestamp"],
            "air_temperature_c": round(temperature, 1),
            "air_humidity_pct": round(humidity, 1),
            "soil_moisture_pct": round(clamp(moisture + gauss(0, 0.2), 0, 100), 1),
            "rainfall_mm": round(rainfall, 1),
            "soil_salinity_ds_m": round(max(0, salinity + gauss(0, 0.05)), 2),
        }


def positive_int(text):
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return value


def send(plots, hours, delay):
    """Post readings to the API like real sensors, one simulated hour at a time."""
    load_dotenv()
    url = os.getenv("API_BASE_URL", "http://127.0.0.1:8000") + "/measurements"
    stored = skipped = 0
    with requests.Session() as session:
        for number, row in enumerate(hours):
            if number:
                time.sleep(delay)
            for plot in plots:
                try:
                    response = session.post(url, json=plot.read(row), timeout=10)
                except requests.RequestException:
                    sys.exit(f"The API is not reachable at {url}. Is it running?")
                if response.status_code == 201:
                    stored += 1
                elif response.status_code == 409:  # already stored
                    skipped += 1
                else:
                    sys.exit(f"The API refused a reading: {response.text}")
            print(f"{row['timestamp']}: {stored} stored, {skipped} already there")


def not_negative(text):
    value = float(text)
    if not 0 <= value < float("inf"):
        raise argparse.ArgumentTypeError("must be 0 or more")
    return value


def main():
    parser = argparse.ArgumentParser(description="Simulate hourly plot sensor readings.")
    parser.add_argument("--plots", type=positive_int, default=3)
    parser.add_argument("--start", default="2024-01-01", help="date in 2023-2025, YYYY-MM-DD")
    parser.add_argument("--hours", type=positive_int, default=24)
    parser.add_argument("--seed", type=int, default=42, help="same seed, same data")
    target = parser.add_mutually_exclusive_group()
    target.add_argument("--out", type=Path, help="JSON Lines file (default: print)")
    target.add_argument("--send", action="store_true", help="send the readings to the API")
    parser.add_argument(
        "--delay", type=not_negative, default=1, help="seconds between hours with --send"
    )
    args = parser.parse_args()

    with WEATHER_FILE.open(encoding="utf-8", newline="") as file:
        weather = list(csv.DictReader(file))
    first = next((i for i, row in enumerate(weather) if row["timestamp"][:10] == args.start), None)
    if first is None:
        parser.error(f"no weather data for {args.start}")
    hours = weather[first : first + args.hours]
    if len(hours) < args.hours:
        parser.error(f"only {len(hours)} hours of weather data available from {args.start}")

    plots = [Plot(number, args.seed) for number in range(1, args.plots + 1)]
    if args.send:
        send(plots, hours, args.delay)
        return

    output = args.out.open("w", encoding="utf-8") if args.out else sys.stdout
    try:
        for row in hours:
            for plot in plots:
                print(json.dumps(plot.read(row)), file=output)
    finally:
        if args.out:
            output.close()


if __name__ == "__main__":
    main()
