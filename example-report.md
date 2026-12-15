## GitHub Actions schedule evidence

**2 of 5** closed windows lack coverage even with optimal pairing.
Empty windows: 1. Still open (not scored): 1.

UTC `*/15 * * * *` · 2026-01-01T00:00:00Z to 2026-01-01T01:20:00Z · allowance 20 min
Unique scheduled records: 3. Ignored: 1 manual, 0 duplicates, 0 outside.
Smallest allowance fitting the same closed ticks with the supplied records: unavailable.

> Export only. Verify pagination/limits, schedule changes and UTC. No causal attribution. Creation is not job success.

### Shortfall witnesses

| First tick | Last tick | Ticks | Distinct candidates |
| --- | --- | --- | --- |
| 2026-01-01T00:00:00Z | 2026-01-01T00:30:00Z | 3 | 2 |
| 2026-01-01T01:00:00Z | 2026-01-01T01:00:00Z | 1 | 0 |

### Closed windows

| Tick | Candidates | First possible creation | Last possible creation |
| --- | --- | --- | --- |
| 2026-01-01T00:00:00Z | 1 | 2026-01-01T00:18:00Z | 2026-01-01T00:18:00Z |
| 2026-01-01T00:15:00Z | 2 | 2026-01-01T00:18:00Z | 2026-01-01T00:33:00Z |
| 2026-01-01T00:30:00Z | 1 | 2026-01-01T00:33:00Z | 2026-01-01T00:33:00Z |
| 2026-01-01T00:45:00Z | 1 | 2026-01-01T00:54:00Z | 2026-01-01T00:54:00Z |
| 2026-01-01T01:00:00Z | 0 | none | none |

### Observed runs

| Created (UTC) | Conclusion in export |
| --- | --- |
| 2026-01-01T00:18:00Z | success |
| 2026-01-01T00:33:00Z | failure |
| 2026-01-01T00:54:00Z | success |

