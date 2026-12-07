import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const D = process.env.D, PORT = process.env.PORT, MODE = process.env.MODE, T = `http://127.0.0.1:${PORT}`;
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  [${MODE}] ${name}: got ${JSON.stringify(got)}${ok ? "" : ", want " + JSON.stringify(want)}`); };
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
const wait = ms => new Promise(r => setTimeout(r, ms));
// the same rule the CRM uses for business hours: Monday to Saturday, 9 AM to 6 PM Eastern
const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(new Date()).map(x => [x.type, x.value]));
const bizNow = !(p.weekday === "Sun" || Number(p.hour) < 9 || Number(p.hour) >= 18);
await fetch(`${T}/__scheduled`); await wait(2500);   // the first run stamps when automatic texts started
await wait(1500);
const r = await fetch(`${T}/api/lead`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Hours Test", phone: "3055557001", email: "h@example.com", service: "Ceramic Coating", make: "BMW", model: "M4", year: "2024", sms_consent: "yes" }) });
eq("the lead is received", (await r.json()).success, true);
await wait(4500);
const msgs = () => run([`SELECT body FROM messages WHERE phone LIKE '%3055557001%' ORDER BY id`])[0].map(x => x[0]);
const want1 = ["Hey Hours! It's Bronson with Divine Detailers."];
const wantNow = MODE === "open" && bizNow ? [...want1, "Saw you were interested in our ceramic coating special.\n\nQuick question: what's the condition of your vehicles paint?"] : want1;
eq(MODE === "night" ? "at night only the first text goes out, the moment the lead comes in" : (bizNow ? "in business hours both texts go out right away" : "outside business hours only the first text goes out"), msgs(), wantNow);
await fetch(`${T}/__scheduled`); await wait(4500);
eq("the next check changes nothing while the hours stay closed", msgs(), wantNow);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
