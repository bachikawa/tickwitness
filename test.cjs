"use strict";
const api = require("./tickwitness.cjs");

function verify({witness, markdown, cli, example, demoOptions}) {
  let checks = 0;
  const expect = (ok, label) => {
    if (!ok) throw Error("Failed: " + label);
    checks++;
  };
  const rejects = fn => {
    let rejected = false;
    try { fn(); } catch { rejected = true; }
    expect(rejected, "invalid input rejected");
  };
  const audit = (rows, opts={}) => witness(rows, {...demoOptions,...opts});
  const r = audit(example);
  expect(audit(Array(20).fill(example[0])).exportLimitWarning !== null, "possible default cutoff");
  expect(audit(Array(1000).fill(example[0])).exportLimitWarning !== null, "possible API cutoff");
  expect(r.scored===5 && r.pending===1 && r.shortfall===2, "demo totals");
  expect(r.manualIgnored===1 && r.emptyWindows===1 && r.proofs[0].ticks===3 && r.proofs[0].runs===2, "manual ignored; shared deficit");
  expect(r.observations[1].conclusion==="failure", "failure is still a record");
  expect(audit([example[0],example[0]]).uniqueRuns===1, "deduplication");
  expect(audit([]).shortfall===5, "empty export");
  expect(audit([example[0]], {window:"15","as-of":"2026-01-01T00:15Z"}).outsideIgnored===1, "future run");
  const at = t => ({...example[0],createdAt:t});
  const closed = {"as-of":"2026-01-01T00:30Z"};
  expect(audit([at("2026-01-01T00:20Z")],closed).maxCovered===1, "inclusive allowance");
  const late = audit([at("2026-01-01T00:20:00.001Z")],closed);
  expect(late.maxCovered===0 && late.minimumCoverSeconds===1200.001, "one millisecond late");
  expect(audit([], {cron:"0 0 29 2 *",from:"2024-02-28T00:00Z","as-of":"2024-03-01T00:00Z"}).scored===1,"leap day");
  expect(audit([], {cron:"0,15-45/15 0 * 1 4"}).scored===4, "ranges, steps, month and weekday");
  for (const cron of ["*/0 * * * *","0 24 * * *","2 0 1 * 0","0 0 * * 7","@hourly","0 0 * * MON","1/3 * * * *"])
    rejects(() => audit([], {cron}));
  for (const from of ["2026-01-01","2026-01-01T09:00+09:00","2025-02-29T00:00Z","2025-12-31T24:00Z"])
    rejects(() => audit([], {from}));
  rejects(() => audit([], {timezone:"Asia/Tokyo"}));
  for (const cron of ["* * * * *", "*/3 * * * *", "0,56 * * * *", "0,58 0,23 * * *"])
    rejects(() => audit([], {cron}));
  expect(audit([], {cron:"0,55 * * * *"}).scored === 3, "exactly five minutes across hours");
  expect(audit([], {cron:"0,58 0,23 * * 4"}).scored === 2, "day restriction prevents midnight neighbours");
  rejects(() => audit([...example,{...example[0],workflowDatabaseId:50}]));
  rejects(() => audit([...example,{...example[0],conclusion:"failure"}]));
  rejects(() => audit([{...example[0],databaseId:1.5}]));
  rejects(() => audit([{...example[0],event:"push"}]));
  rejects(() => cli(["--json"],()=>"{not valid"));
  rejects(() => cli(["--demo","--demo"]));
  rejects(() => cli(["--demo","--timezone","UTC"]));
  const leak = audit([{...example[0],name:"SECRET",url:"SECRET",conclusion:"\nSECRET",databaseId:99119911}]);
  expect(!/SECRET|99119911/.test(JSON.stringify(leak)+markdown(leak)), "redaction");
  const args = Object.entries(demoOptions).flatMap(([k,v])=>["--"+k,v]);
  const run = cli([...args,"--check","--json"],()=>JSON.stringify(example));
  expect(run.code===1 && JSON.parse(run.output).shortfall===2, "check: shortfall");
  expect(cli([...args.map(x=>x===demoOptions.cron?"0 0 * * *":x),"--check"],()=>JSON.stringify(example)).code===0,"check: covered");
  expect(cli([...args.map(x=>x===demoOptions.cron?"0 2 * * *":x),"--check"],()=>"[]").code===2,"check: no closed ticks");
  expect(cli(["--demo"]).output===markdown(r), "demo CLI");

  // Independent oracle: enumerate every partial one-to-one assignment,
  // including crossed pairs. Also verify every reported shortage witness.
  let cases = 0;
  for (const window of [1,10,15,20,30,45]) {
    for (let mask=0; mask<256; mask++) {
      const offsets = [0,7,15,18,30,34,45,60].filter((_,i)=>mask & (1<<i));
      const rows = offsets.map((m,i)=>({...example[0],databaseId:i+1,createdAt:new Date(Date.parse(demoOptions.from)+60000*m).toISOString()}));
      const result = audit(rows.reverse(),{window:String(window),"as-of":"2026-01-01T01:00Z"});
      let best=0, minimum=Infinity;
      function visit(tick, used, hit, peak) {
        if (tick + window > 60) {
          best = Math.max(best,hit);
          if (used.toString(2).replaceAll('0','').length===result.scored) minimum=Math.min(minimum,peak);
          return;
        }
        visit(tick+15,used,hit,peak);
        for (let i=0;i<offsets.length;i++) {
          if (used & (1<<i) || offsets[i]<tick) continue;
          const lag = offsets[i]-tick;
          visit(tick+15,used | (1<<i),hit+Number(lag<=window),Math.max(lag,peak));
        }
      }
      visit(0,0,0,0);
      expect(result.maxCovered===best,"maximal matching "+mask);
      expect(result.minimumCoverSeconds===(Number.isFinite(minimum)?minimum*60:null),"min delay "+mask);
      let sum = 0;
      for (const p of result.proofs) {
        const first=Date.parse(p.start), last=Date.parse(p.end);
        const candidates=rows.filter(row=>Date.parse(row.createdAt)>=first && Date.parse(row.createdAt)<=last+60000*window).length;
        expect(p.ticks>p.runs && p.runs===candidates,"check witness "+mask);
        sum+=p.ticks-p.runs;
      }
      expect(sum===result.shortfall,"witnesses explain every missing slot "+mask);
      cases++;
    }
  }
  return {checks,cases};
}

const {cases,checks} = verify(api);
console.log("PASS:",checks,"checks including",cases,"independently enumerated matching cases.");
