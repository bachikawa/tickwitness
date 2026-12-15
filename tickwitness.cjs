#!/usr/bin/env node

"use strict";

const demoOptions = {"cron":"*/15 * * * *","from":"2026-01-01T00:00Z","as-of":"2026-01-01T01:20Z","window":"20"};

const example = [
  {
    "databaseId": 101,
    "workflowDatabaseId": 99,
    "event": "schedule",
    "createdAt": "2026-01-01T00:18:00Z",
    "conclusion": "success"
  },
  {
    "databaseId": 102,
    "workflowDatabaseId": 99,
    "event": "schedule",
    "createdAt": "2026-01-01T00:33:00Z",
    "conclusion": "failure"
  },
  {
    "databaseId": 103,
    "workflowDatabaseId": 99,
    "event": "schedule",
    "createdAt": "2026-01-01T00:54:00Z",
    "conclusion": "success"
  },
  {
    "databaseId": 104,
    "workflowDatabaseId": 99,
    "event": "workflow_dispatch",
    "createdAt": "2026-01-01T01:05:00Z",
    "conclusion": "success"
  }
];

function witness(records, options) {
  const minute = 60000;
  const bad = (message) => { throw new Error(message); };
  const iso = t => new Date(t).toISOString().replace(/\.000Z$/, "Z");
  function utc(value) {
    const m = typeof value === "string" && /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(:\d\d)?(?:\.(\d{1,3}))?Z$/.exec(value);
    if (!m || (m[3] && !m[2])) bad("Use UTC timestamps like 2026-02-01T00:00:00Z.");
    const canonical = m[1] + (m[2] || ":00") + "." + (m[3] || "").padEnd(3, "0") + "Z";
    const ms = Date.parse(canonical);
    if (!Number.isFinite(ms) || new Date(ms).toISOString() !== canonical) bad("Invalid calendar date.");
    return ms;
  }

  const start = utc(options.from), end = utc(options["as-of"]);
  if (start >= end || end - start > 366 * 1440 * minute) bad("Choose a positive interval of at most 366 days.");
  if (!/^[1-9]\d{0,3}$/.test(options.window) || +options.window > 1440) bad("Window must be 1 to 1440 whole minutes.");
  const span = +options.window * minute;

  // Intentionally small UTC cron subset. Do not guess about DST or day-field semantics.
  if (Object.hasOwn(options, 'timezone')) bad('UTC only. Do not supply a timezone.');
  const raw = options.cron;
  if (typeof raw !== "string" || raw.length > 256 || !/^[0-9,*/ -]+$/.test(raw)) bad("Use one numeric five-field UTC cron.");
  const parts = raw.trim().split(/ +/);
  if (parts.length !== 5 || (parts[2] !== "*" && parts[4] !== "*")) bad("Use 5 fields; leave either day field as *.");
  function field(part, min, max) {
    const values = new Set();
    for (const term of part.split(",")) {
      const m = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(term);
      if (!m || (m[1] === "*" && m[2]) || (m[1] !== "*" && !m[2] && m[3])) bad("Invalid cron term; step only * or a range.");
      const a = m[1] === "*" ? min : +m[1];
      const b = m[1] === "*" ? max : +(m[2] || m[1]);
      const step = +(m[3] || "1");
      if (a < min || b > max || b < a || !step) bad("Cron range or step out of bounds.");
      for (let i = a; i <= b; i += step) values.add(i);
    }
    return values;
  }
  const [mins, hours, dom, months, dow] = parts.map((x,i) => field(x,[0,0,1,1,0][i],[59,23,31,12,6][i]));
  const spacingError = "GitHub Actions requires at least 5 minutes between scheduled ticks.";
  const sortedMinutes = [...mins].sort((a,b) => a - b);
  if (sortedMinutes.some((m,i) => i > 0 && m - sortedMinutes[i-1] < 5)) bad(spacingError);
  if (60 - sortedMinutes.at(-1) + sortedMinutes[0] < 5 &&
      [...hours].some(h => hours.has(h+1))) bad(spacingError);
  const ticks = [];
  let previousTick = -Infinity;
  let pending = 0;
  // Include the edges to catch close neighbours across midnight.
  for (let t = Math.ceil(start / minute) * minute - 4 * minute; t <= end + 4 * minute; t += minute) {
    const d = new Date(t);
    if (!mins.has(d.getUTCMinutes()) || !hours.has(d.getUTCHours()) || !months.has(d.getUTCMonth()+1)
      || !dom.has(d.getUTCDate()) || !dow.has(d.getUTCDay())) continue;
    if (t - previousTick < 5 * minute) bad(spacingError);
    previousTick = t;
    if (t < start || t > end) continue;
    if (t + span <= end) ticks.push(t);
    else pending++;
    if (ticks.length > 20000) bad("Over 20,000 mature ticks. Choose a shorter range.");
  }

  if (!Array.isArray(records) || records.length > 20000) bad("Expected a gh run list JSON array, up to 20,000 rows.");
  const runs = [], seen = new Map();
  let workflow, duplicate = 0, outside = 0, manual = 0;
  const conclusions = new Set(["success","failure","cancelled","skipped","timed_out","stale","action_required","neutral","startup_failure"]);
  for (const row of records) {
    if (!row || !["schedule","workflow_dispatch"].includes(row.event)) bad("Filter with --event schedule. Only optional manual rows may be mixed in.");
    const {workflowDatabaseId: wf, databaseId: id, conclusion} = row;
    if (![wf,id].every(v => Number.isSafeInteger(v) && v > 0)) bad("Include positive numeric databaseId and workflowDatabaseId.");
    if (workflow !== undefined && wf !== workflow) bad("Mixed workflows. Export one workflow at a time.");
    workflow = wf;
    const time = utc(row.createdAt);
    const outcome = conclusions.has(conclusion) ? conclusion : "other/unknown";
    if (seen.has(id)) {
      const previous = seen.get(id);
      if (previous.time !== time || previous.outcome !== outcome || previous.event !== row.event) bad("Conflicting duplicate run ID. Use a single export.");
      duplicate++;
      continue;
    }
    seen.set(id, {time,outcome,event:row.event});
    if (time < start || time > end) { outside++; continue; }
    if (row.event === "workflow_dispatch") { manual++; continue; }
    runs.push({time,outcome});
  }
  runs.sort((a,b) => a.time - b.time || (a.outcome < b.outcome ? -1 : a.outcome > b.outcome ? 1 : 0));

  // Equal-width windows have ordered deadlines. Give the earliest unexpired
  // tick the first eligible unused run. Crossed pairs can always be uncrossed.
  let left = 0, right = 0, next = 0, matched = 0, empty = 0;
  let first = 0, runStart = 0, consumed = 0, minimum = 0;
  const proofs = [], timeline = [];
  for (let i = 0; i < ticks.length; i++) {
    const tick = ticks[i];
    while (left < runs.length && runs[left].time < tick) left++;
    right = Math.max(right, left);
    while (right < runs.length && runs[right].time <= tick + span) right++;
    if (left === right) empty++;
    timeline.push({tick:iso(tick), candidates:right-left,
      first:left < right ? iso(runs[left].time) : null,
      last:left < right ? iso(runs[right-1].time) : null});
    if (left >= next) { first = i; runStart = next = left; }
    if (next < right) { matched++; next++; }
    else {
      // All candidates for these consecutive ticks lie between runStart and
      // right. Fewer distinct runs than ticks proves a shortfall.
      const proof = {start:iso(ticks[first]), end:iso(tick), ticks:i-first+1, runs:right-runStart};
      if (proofs.at(-1)?.start === proof.start) proofs.pop();
      proofs.push(proof);
    }
    // Independent sensitivity check: remove deadlines, not release times.
    consumed = Math.max(consumed, left);
    if (consumed < runs.length) minimum = Math.max(minimum, runs[consumed++].time - tick);
    else minimum = Infinity;
  }
  return {
    cronUTC:parts.join(" "), from:iso(start), asOf:iso(end), windowMinutes:+options.window,
    scored:ticks.length, pending, maxCovered:matched, shortfall:ticks.length-matched, emptyWindows:empty,
    minimumCoverSeconds:ticks.length && Number.isFinite(minimum) ? minimum / 1000 : null,
    uniqueRuns:runs.length, manualIgnored:manual, duplicatesIgnored:duplicate, outsideIgnored:outside,
    exportLimitWarning: records.length === 20 || records.length >= 1000 ? "Possible CLI/API limit. Re-export smaller date slices; verify completeness." : null,
    caveat:"Export only. Verify pagination/limits, schedule changes and UTC. No causal attribution.",
    proofs, timeline, observations:runs.map(r => ({createdAt:iso(r.time), conclusion:r.outcome}))
  };
}

function markdown(r) {
  const lines = ["## GitHub Actions schedule evidence", "",
    r.scored ? `**${r.shortfall} of ${r.scored}** closed windows lack coverage even with optimal pairing.` : "**No closed windows** to score.",
    `Empty windows: ${r.emptyWindows}. Still open (not scored): ${r.pending}.`, "",
    `UTC \`${r.cronUTC}\` · ${r.from} to ${r.asOf} · allowance ${r.windowMinutes} min`,
    `Unique scheduled records: ${r.uniqueRuns}. Ignored: ${r.manualIgnored} manual, ${r.duplicatesIgnored} duplicates, ${r.outsideIgnored} outside.`,
    `Smallest allowance fitting the same closed ticks with the supplied records: ${r.minimumCoverSeconds === null ? "unavailable" : r.minimumCoverSeconds + " seconds"}.`, "",
    `> ${r.caveat} Creation is not job success.`, ""];
  if (r.exportLimitWarning) lines.push(`> **Warning:** ${r.exportLimitWarning}`, "");
  function table(title, header, rows, format) {
    if (!rows.length) return;
    lines.push(`### ${title}`, "", `| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`);
    for (const row of rows.slice(0,60)) lines.push(`| ${format(row).join(" | ")} |`);
    if (rows.length > 60) lines.push("", `${rows.length-60} more rows; use --json for all.`);
    lines.push("");
  }
  table("Shortfall witnesses",["First tick","Last tick","Ticks","Distinct candidates"],
    r.proofs, p => [p.start,p.end,p.ticks,p.runs]);
  table("Closed windows",["Tick","Candidates","First possible creation","Last possible creation"],
    r.timeline, t => [t.tick,t.candidates,t.first || "none",t.last || "none"]);
  table("Observed runs",["Created (UTC)","Conclusion in export"],
    r.observations, o => [o.createdAt,o.conclusion]);
  return lines.join("\n");
}

function cli(argv, input) {
  const opts = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!["--cron","--window","--from","--as-of","--check","--json","--demo"].includes(flag) || flag.slice(2) in opts)
      throw Error("Unknown or duplicate option. See --help.");
    if (["--json","--check","--demo"].includes(flag)) opts[flag.slice(2)] = true;
    else {
      const val = argv[++i];
      if (!val || val.startsWith("--")) throw Error("Missing value. See --help.");
      opts[flag.slice(2)] = val;
    }
  }
  let r;
  if (opts.demo) {
    if (Object.keys(opts).some(k => !["demo","check","json"].includes(k))) throw Error("--demo takes no schedule options.");
    r = witness(example, demoOptions);
  } else {
    const raw = input();
    let data;
    try { data = JSON.parse(raw.replace(/^\uFEFF/,"")); }
    catch { throw Error("Expected UTF-8 JSON from gh run list. See --help."); }
    r = witness(data, opts);
  }
  return {output:opts.json ? JSON.stringify(r,null,2) : markdown(r), code:opts.check ? (!r.scored ? 2 : Number(r.shortfall>0)) : 0};
}

module.exports = {witness, markdown, cli, example, demoOptions};
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0 || (args.length === 1 && args[0] === "--help")) {
    console.log("node tickwitness.cjs --cron '*/15 * * * *' --window 20 --from 2026-01-01T00:00Z --as-of 2026-01-01T01:20Z [--json] [--check] < runs.json\nnode tickwitness.cjs --demo\nOne UTC workflow; minutes; use a complete gh run list export. See README.");
    process.exitCode = args.length ? 0 : 2;
  } else {
    function read() {
      const fs = require("node:fs"), chunks = [];
      let size = 0;
      for (;;) {
        const buf = Buffer.allocUnsafe(65536);
        let n;
        try { n = fs.readSync(0,buf,0,buf.length,null); }
        catch { throw Error("Cannot read standard input."); }
        if (!n) break;
        if ((size += n) > 8*1024*1024) throw Error("Input exceeds 8 MiB.");
        chunks.push(buf.subarray(0,n));
      }
      try { return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)); }
      catch { throw Error("Input must be UTF-8."); }
    }
    try {
      const result = cli(args, read);
      console.log(result.output);
      process.exitCode = result.code;
    } catch (err) {
      console.error("tickwitness:", err.message);
      process.exitCode = 2;
    }
  }
}
