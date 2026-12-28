# Dashboard

Start the [API](api.md) first, then:

```
uv run streamlit run src/dashboard/app.py
```

It opens at http://localhost:8501. The dashboard only talks to the API, never to a database.
The API address is `API_BASE_URL` in `.env`, or `http://127.0.0.1:8000` if it is not set.

| Part | Shows |
|---|---|
| Top | The status of every plot |
| Latest reading | The five sensor values and when they were measured |
| Alerts | Active watches with the readings behind them, and seasonal reminders |
| Suggested actions | Documented treatments for the active alerts; indicative only |
| Charts | Each value over the last 24 hours, 3, 7, or 30 days, and as a table |
| Where these answers came from | Cache HIT, MISS, or BYPASS and the time of each request |

**Look back in time** shows a plot as it was at an earlier date. With the sample data for
2024, plot P001 has these examples at 06:00 UTC:

| Date | Watch |
|---|---|
| 12 April 2024 | Alternaria heart rot |
| 20 May 2024 | Gray mold |
| 16 August 2024 | Coniella |
| 14 September 2024 | Fruit cracking |
