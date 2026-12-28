"""Pomegranate dashboard. It only talks to the API, never to a database.

Run: uv run streamlit run src/dashboard/app.py
"""

import os
import time
from datetime import UTC, date, datetime
from datetime import time as clock

import altair as alt
import pandas as pd
import requests
import streamlit as st
from dotenv import load_dotenv

load_dotenv()
API = os.getenv("API_BASE_URL", "http://127.0.0.1:8000")

METRICS = {
    "air_temperature_c": ("Air temperature", "°C"),
    "air_humidity_pct": ("Air humidity", "%"),
    "soil_moisture_pct": ("Soil moisture", "%"),
    "rainfall_mm": ("Rainfall", "mm"),
    "soil_salinity_ds_m": ("Soil salinity", "dS/m"),
}
PERIODS = {"24 hours": 24, "3 days": 72, "7 days": 168, "30 days": 720}
TIME_AXIS = alt.Axis(grid=False, format="%d %b %H:%M", tickCount=4, labelOverlap=True)
STATUS = {
    "ok": ("No watch", "green", ":material/check_circle:"),
    "watch": ("Watch", "orange", ":material/warning:"),
    "no-data": ("No data", "gray", ":material/help:"),
}


def get(path, **params):
    """Call the API and return (data, cache result, milliseconds)."""
    started = time.perf_counter()
    try:
        response = requests.get(f"{API}{path}", params=params, timeout=15)
        response.raise_for_status()
    except requests.HTTPError as error:
        st.error(f"The API could not answer: {error}")
        st.stop()
    except requests.RequestException:
        st.error(f"The API is not reachable at {API}. Is it running?")
        st.stop()
    elapsed = (time.perf_counter() - started) * 1000
    return response.json(), response.headers.get("X-Cache", "-"), elapsed


def show_time(text):
    return f"{datetime.fromisoformat(text):%d %B %Y, %H:%M} UTC"


def show_alert(alert):
    with st.container(border=True):
        st.markdown(f"**{alert['problem']}** ({alert['type']})")
        st.caption(f"Documented for: {alert['documented_for']}")
        for item in alert["evidence"]:
            st.markdown(f"- {item['condition']}: **{item['observed']}**", help=item["basis"])
        if alert["look_for"]:
            st.markdown("Look for: " + "; ".join(alert["look_for"]).lower())


def show_chart(readings, field):
    name, unit = METRICS[field]
    color = "#338ced" if st.context.theme.type == "dark" else "#257de0"
    base = alt.Chart(readings).encode(
        x=alt.X("timestamp:T", title=None, scale=alt.Scale(type="utc"), axis=TIME_AXIS),
        y=alt.Y(f"{field}:Q", title=None, scale=alt.Scale(zero=field == "rainfall_mm")),
        tooltip=[
            alt.Tooltip("timestamp:T", title="Time (UTC)", format="%d %b %Y %H:%M"),
            alt.Tooltip(f"{field}:Q", title=f"{name} ({unit})"),
        ],
    )
    marks = (
        base.mark_bar(color=color, width=2)
        if field == "rainfall_mm"
        else base.mark_line(color=color, strokeWidth=2)
    )
    # Invisible wide bars make the tooltip easy to reach.
    hover = base.mark_rule(strokeWidth=12, opacity=0)
    st.markdown(f"**{name}** ({unit})")
    st.altair_chart((marks + hover).properties(height=180), width="stretch")


st.set_page_config(
    page_title="Pomegranate plots",
    page_icon="🌱",
    layout="wide",
    run_every=5 if st.session_state.get("auto_refresh") else None,
)
st.title("Pomegranate plots")

plots = {plot["id"]: plot for plot in get("/plots")[0]}
if not plots:
    st.info("No plots yet. Run import_data.py first.")
    st.stop()

with st.sidebar:
    plot_id = st.selectbox(
        "Plot", list(plots), format_func=lambda i: f"{i} ({plots[i]['variety']})"
    )
    period = st.selectbox("Charts show the last", list(PERIODS), index=1)
    look_back = st.toggle("Look back in time")
    when = {}
    if look_back:
        day = st.date_input("Day", date(2024, 5, 20), min_value=date(2000, 1, 1))
        hour = st.time_input("Time (UTC)", clock(6, 0), step=3600)
        when = {"at": datetime.combine(day, hour, UTC).isoformat()}
    st.toggle("Refresh every 5 seconds", key="auto_refresh")
    st.button("Refresh now", icon=":material/refresh:")

with st.container(horizontal=True):
    for each in plots:
        label, color, icon = STATUS[get(f"/plots/{each}/status", **when)[0]["status"]]
        st.badge(f"{each}: {label}", icon=icon, color=color)

plot = plots[plot_id]
st.header(plot_id)
st.markdown(
    f"{plot['variety']} · {plot['region']} · {plot['area_ha']:g} ha · "
    f"{plot['soil']['type']} soil · {plot['farmer']}"
)

calls = {}
alerts, *calls["Alerts"] = get(f"/plots/{plot_id}/alerts", **when)
if alerts["status"] == "no-data":
    st.info("No sensor readings for this plot at this time.")
    st.stop()

history, *calls["History"] = get(
    f"/plots/{plot_id}/measurements", hours=PERIODS[period], **when
)
if look_back:
    latest = history[-1]
else:
    latest, *calls["Latest reading"] = get(f"/plots/{plot_id}/latest")
advice, *calls["Recommendation"] = get(f"/plots/{plot_id}/recommendation", **when)

st.subheader("Reading at this time" if look_back else "Latest reading")
st.caption(f"Measured on {show_time(latest['timestamp'])}. Alerts below use this time as now.")
for column, (field, (name, unit)) in zip(st.columns(len(METRICS)), METRICS.items()):
    column.metric(f"{name} ({unit})", f"{latest[field]:g}", border=True)

left, right = st.columns(2, gap="large")
with left:
    st.subheader("Alerts")
    if not alerts["watches"]:
        st.markdown("No watch: sensor readings do not match any known risk conditions.")
    for alert in alerts["watches"]:
        show_alert(alert)
    if alerts["reminders"]:
        with st.expander(f"Seasonal reminders ({len(alerts['reminders'])})"):
            st.caption("It is the season to look for these. This is not a sign of a problem.")
            for alert in alerts["reminders"]:
                show_alert(alert)
with right:
    st.subheader("Suggested actions")
    st.warning(advice["notice"], icon=":material/info:")
    if not advice["actions"]:
        st.markdown("Nothing to suggest right now.")
    for action in advice["actions"]:
        note = " (seasonal)" if action["reason"] == "reminder" else ""
        st.markdown(
            f"**{action['treatment']}**{note}: {action['description']}  \n"
            f"For: {', '.join(action['helps_with']).lower()}"
        )

st.subheader(f"Last {period}")
readings = pd.DataFrame(history)
readings["timestamp"] = pd.to_datetime(readings["timestamp"], utc=True)
columns = st.columns(2, gap="large")
for index, field in enumerate(METRICS):
    with columns[index % 2]:
        show_chart(readings, field)
with st.expander("Show the readings as a table"):
    st.dataframe(readings[["timestamp", "sensor_id", *METRICS]], hide_index=True)

with st.expander("Where these answers came from"):
    st.caption(
        "HIT: from the Redis cache. MISS: from the databases, then cached. "
        "BYPASS: the cache was not used. A dash means the endpoint is never cached."
    )
    st.dataframe(
        [
            {"Request": name, "Cache": cache, "Time (ms)": round(elapsed, 1)}
            for name, (cache, elapsed) in calls.items()
        ],
        hide_index=True,
    )
