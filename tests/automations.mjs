import { execFileSync } from "node:child_process";
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join } from "node:path";
const D = process.env.D, PORT = process.env.PORT, T = `http://127.0.0.1:${PORT}`;
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: got ${JSON.stringify(got)}${ok ? "" : ", want " + JSON.stringify(want)}`); };
const files = []; (function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith(".sqlite") && files.push(p); } })(join(D, "state"));
const py = `
import sqlite3,sys,json
for f in ${JSON.stringify(files)}:
    c=sqlite3.connect(f)
    try: c.execute("SELECT 1 FROM automation_runs LIMIT 1")
    except Exception: continue
    out=[]
    for sql in json.loads(sys.stdin.read()):
        cur=c.execute(sql)
        if sql.strip().upper().startswith("SELECT"): out.append(cur.fetchall())
    c.commit(); print(json.dumps(out)); break
`;
const run = list => JSON.parse(execFileSync("python3", ["-c", py], { input: JSON.stringify(list) }).toString().trim().split("\n").pop() || "[]");
const tick = async () => { await fetch(`${T}/__scheduled`); await new Promise(r => setTimeout(r, 2500)); };
// an existing lead (a few hours old, agreed to texts) is in the CRM before the automations are switched on
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (501,'quote','Already Here','3055500501','Window Tint','new',400,datetime('now','-3 hours'),1)`]);
await tick();
const since = run([`SELECT v FROM dial_settings WHERE k='auto_since'`])[0];
eq("the first run stamps when automatic texts started", since.length === 1 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(since[0][0]), true);
eq("an existing lead gets no automatic text", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=501`])[0][0][0], 0);
// a lead that comes in afterwards is texted
await new Promise(r => setTimeout(r, 2500));
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (502,'quote','Came After','3055500502','Window Tint','new',400,datetime('now'),1)`]);
await tick();
eq("a lead that came in after is picked up by the automation", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=502`])[0][0][0] > 0, true);
eq("the existing lead is still left alone", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=501`])[0][0][0], 0);
// a job already booked before the switch still gets its appointment reminder (about 2 hours before it)
const et = new Date(Date.now() + 110 * 60000), pr = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(et).map(x => [x.type, x.value]));
const appt = `${pr.year}-${pr.month}-${pr.day}T${pr.hour}:${pr.minute}`;
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent,appt_at) VALUES (503,'quote','Booked Earlier','3055500503','Window Tint','booked',400,datetime('now','-5 days'),1,'${appt}')`]);
await tick();
eq("an appointment booked before the switch still gets its reminder", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=503`])[0][0][0] > 0, true);
eq("and the old new-lead follow-up still skips that lead", run([`SELECT COUNT(*) FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE r.lead_id=503 AND a.kind='sequence'`])[0][0][0], 0);
// old leads stay in the audience for promotional campaigns (one-off blasts are not touched by the automation start time)
const ck = readFileSync(join(D, "cj"), "utf8").split("\n").map(l => l.split("\t")).find(c => c[5] === "dd_session"), cookie = ck ? "dd_session=" + ck[6] : "";
const pv = await (await fetch(`http://localhost:${PORT}/admin/campaigns/preview`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ audience: {} }) })).json();
eq("older leads are still in a promotional blast's audience", [pv.success, pv.count], [true, 3]);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
