# tickwitness

**Did GitHub Actions create a run for every scheduled tick?** Compare a workflow’s exported run history with its UTC cron. Get Markdown for a support ticket or JSON for CI. No webhook, GitHub token, database or workflow change needed by the analyzer.

[日本語ガイド](README.ja.md) · [Example report](example-report.md) · MIT · Node.js 20+ · Zero dependencies

```sh
node tickwitness.cjs --demo
```

The demo has a run at 00:18 and another at 00:33. All three ticks below have a candidate within 20 minutes. They **cannot all have separate runs**:

```text
00:00  ├─────────────●─┤           00:18 ✓
00:15              ├─●───────────●─┤
00:30                          ├─●─────────────┤  00:33 ✗
```

A failed run still proves a record was created. A manual dispatch at 01:05 doesn't cover the 01:00 tick. In the [full demo](example.json), five windows have closed: **one has no candidate, another is impossible to cover without counting a record twice**. Which of those first three ticks was late or absent? Run creation times alone can't tell you.

## Audit an existing workflow

For **one workflow with one unchanged UTC schedule**. Pick a period when the workflow was enabled on the default branch. Replace the repo, workflow, dates and cron below. Only the optional export command talks to GitHub.

```sh
gh run list --repo OWNER/REPO --workflow nightly.yml --all \
  --event schedule --created '2026-01-01..2026-01-02' --limit 1000 \
  --json databaseId,workflowDatabaseId,event,createdAt,conclusion > runs.json

node tickwitness.cjs --cron '*/15 * * * *' --window 20 \
  --from 2026-01-01T00:00Z --as-of 2026-01-02T00:20Z < runs.json
```

Use `example.json` instead to try the CLI offline, or `node tickwitness.cjs --demo --json`. On PowerShell, pipe `Get-Content -Raw .\example.json | node .\tickwitness.cjs --cron '*/15 * * * *' --window 20 --from 2026-01-01T00:00Z --as-of 2026-01-01T01:20Z`. Supply UTF-8 JSON.

**Before sharing a report:**

- [gh run list](https://cli.github.com/manual/gh_run_list) defaults to 20 runs. Include disabled workflows with `--all` and never filter by success. [GitHub search](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow) caps these filtered queries at 1,000 results. If you reach the limit, export smaller date slices and combine the JSON arrays before analysis. Exact duplicate IDs count once; contradictory snapshots are rejected. Array length alone cannot confirm completeness.
- Dates are inclusive. Supply `--as-of` no later than the end of the export and no later than the observation time. If a schedule changed, split the period. A deleted run, truncated export or disabled workflow can look just like a skipped event.
- The report omits run IDs, repo names, URLs, branches and messages. It does show the cron, UTC times and whitelisted conclusions. Review the timing information before sharing. Do not attach the raw export.
- GitHub supports [time zones, delays and disabled schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). This tool does not fetch YAML or infer the original timezone. Do not pass non-UTC or multi-cron schedules. It cannot distinguish scheduler failure, throttling or a configuration issue.

## Reading the result

- A tick is a scheduled instant. It is scored only after **tick + window** has elapsed. Open windows remain pending even if a record already exists. The allowance is your chosen tolerance, not a GitHub SLA.
- For each tick, candidate records have `createdAt` in **[tick, tick + window]**, not `startedAt` or completion time. Assigned records are unique. We count the **minimum shortfall in this export**, not the exact number of events dropped. A run from an earlier tick may happen to fit the next window. A score of zero does not establish reliability.
- The witnesses give groups of consecutive ticks with fewer distinct candidate records than ticks. The timeline lists possible records, not inferred pairings. For an alternative tolerance, the minimum-cover metric removes deadlines and finds the smallest delay that could cover the **same set of scored ticks**. Unavailable means no full pairing in the export or no closed ticks.
- Windows finish in the same order they start. Pairing the earliest possible unused record with the earliest tick maximizes coverage: crossing a later pairing back to an earlier candidate cannot break either deadline. After sorting, two monotone indices make this linear in ticks and records. For minimum tolerance, the same earliest-record choice minimizes the largest delay when every scored tick is required.

## CLI contract

`--cron` accepts five numeric fields in UTC. Use lists, ranges, `*`, `*/n` or `a-b/n`; Sunday is 0. Leave either weekday or day-of-month as `*`. No month/day names or timezone flags. Use a valid GitHub schedule (at least 5 minutes apart); this isn't a full cron validator. `--from` and `--as-of` require ISO timestamps with `Z`. `--window` takes 1–1,440 whole minutes.

Input: UTF-8 JSON array up to 8 MiB and 20,000 rows. Interval up to 366 days and 20,000 closed ticks. Numeric positive IDs are required. Only schedule events and optional manual dispatches are accepted. Each Markdown table shows up to 60 rows; `--json` includes everything. Default exit status: 0 for valid reports, 2 for invalid input. With `--check`: 1 for a shortfall, 2 for invalid input or no closed windows, 0 otherwise.

```sh
node test.cjs
```

The tests compare the matcher against exhaustive one-to-one assignments for 1,536 small scenarios. For bugs, contribute a **synthetic** minimized fixture and expected result, not production logs.

### Why this exists

Maintainers have asked how to investigate [hourly schedules seen only every 3–9 hours](https://github.com/orgs/community/discussions/210012) and [intermittent missing records](https://github.com/orgs/community/discussions/213381). tickwitness measures evidence you already have, including incidents before you installed a monitor. It doesn't run a watchdog or retry jobs.
