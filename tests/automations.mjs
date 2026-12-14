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
const tick = async () => { await fetch(`${T}/__scheduled`); await new Promise(r => setTimeout(r, 4500)); };
// an existing lead (a few hours old, agreed to texts) is in the CRM before the automations are switched on
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (501,'quote','Already Here','3055500501','Ceramic Coating','new',400,datetime('now','-3 hours'),1)`]);
await tick();
const since = run([`SELECT v FROM dial_settings WHERE k='auto_since'`])[0];
eq("the first run stamps when automatic texts started", since.length === 1 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(since[0][0]), true);
eq("an existing lead gets no automatic text", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=501`])[0][0][0], 0);
// a lead that comes in afterwards is texted
await new Promise(r => setTimeout(r, 2500));
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (502,'quote','Came After','3055500502','Ceramic Coating','new',400,datetime('now'),1)`]);
await tick();
eq("the new ceramic coating intro is added and active, the starter follow-up is switched off", run([`SELECT name, active FROM automations ORDER BY id`])[0].filter(r => /New lead/.test(r[0])), [["New lead follow-up", 0], ["New lead intro (ceramic coating)", 1]]);
eq("a lead that came in after gets both intro texts back to back", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=502`])[0][0][0], 2);
const intro = run([`SELECT body FROM messages WHERE lead_id=502 ORDER BY id`])[0].map(r => r[0]);
eq("text 1 is sent exactly as written, nothing added", intro[0], "Hey Came! It's Bronson with Divine Detailers.");
eq("text 2 is the ceramic coating question, word for word", intro[1], "Saw you were interested in our ceramic coating special.\n\nQuick question: what's the condition of your vehicles paint?");
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (505,'quote','Tint Person','3055500505','Window Tint','new',400,datetime('now'),1)`]);
await tick();
eq("a window tint lead is not sent the ceramic coating intro", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=505`])[0][0][0], 0);
eq("the existing lead is still left alone", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=501`])[0][0][0], 0);
// 48 hours later the third text goes out (time is moved back to test it)
run([`UPDATE leads SET created_at=datetime('now','-49 hours') WHERE id=502`, `UPDATE automation_runs SET at=datetime('now','-49 hours') WHERE lead_id=502`, `UPDATE dial_settings SET v=datetime('now','-5 days') WHERE k='auto_since'`]);
await tick();
const third = run([`SELECT body FROM messages WHERE lead_id=502 ORDER BY id`])[0].map(r => r[0]);
eq("after 48 hours the third text goes out, signed with the texting number", [third.length, third[2]], [3, "What's up Came, we've only got a couple of ceramic coating spots left this week. Still interested? Just reply and I'll get you set up. -Bronson (305) 555-0000"]);
// a job already booked before the switch still gets its appointment reminder (about 2 hours before it)
const et = new Date(Date.now() + 110 * 60000), pr = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(et).map(x => [x.type, x.value]));
const appt = `${pr.year}-${pr.month}-${pr.day}T${pr.hour}:${pr.minute}`;
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent,appt_at) VALUES (503,'quote','Booked Earlier','3055500503','Window Tint','booked',400,datetime('now','-5 days'),1,'${appt}')`]);
await tick();
eq("an appointment booked before the switch still gets its reminder", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=503`])[0][0][0] > 0, true);
eq("and the old new-lead follow-up still skips that lead", run([`SELECT COUNT(*) FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE r.lead_id=503 AND a.kind='sequence'`])[0][0][0], 0);
// promotional blasts use the Pipeline's groups: open leads by age (d1 1-2 days, d3 3-6, d7 7+, d30 30+), later steps as real stages; old saved campaigns still work
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (504,'quote','Ten Days Old','3055500504','Window Tint','contacted',400,datetime('now','-10 days'),1)`]);
const ck = readFileSync(join(D, "cj"), "utf8").split("\n").map(l => l.split("\t")).find(c => c[5] === "dd_session"), cookie = ck ? "dd_session=" + ck[6] : "";
const count = async stages => (await (await fetch(`http://localhost:${PORT}/admin/campaigns/preview`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ audience: { stages } }) })).json()).count;
eq("no groups ticked: everyone except NO, old leads included", await count([]), 5);
eq("1-2 days: open leads that came in the last two days", await count(["d1"]), 3);
eq("3-6 days: nobody here", await count(["d3"]), 0);
eq("7+ days: the 10-day-old open lead", await count(["d7"]), 1);
eq("Deposit collected is a real stage", await count(["booked"]), 1);
eq("an older saved campaign listing an open stage still means open leads of any age", await count(["new"]), 4);
eq("age groups and stages combine", await count(["d1", "booked"]), 4);
// a blast drips: one batch, then a wait before the next
run(Array.from({ length: 25 }, (_, i) => `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (${600 + i},'quote','Drip ${i}','30555006${String(i).padStart(2, "0")}','Window Tint','contacted',400,datetime('now','-20 days'),0)`));
// regression: when the first lead in a group had texted STOP, "Send now" said "Nobody matches that group" although others matched
run([`INSERT OR IGNORE INTO sms_optout (phone) VALUES ('3055500504')`]);
const sch = await (await fetch(`http://localhost:${PORT}/admin/campaign`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "Opt-out first", body: "Hi {first}, promo", audience: { stages: ["d7"] }, mode: "schedule", send_at: "2099-01-01T10:00", batch: 10, gap_min: 15 }) })).json();
eq("a group still sends when its first lead has opted out", [sch.success, sch.status], [true, "scheduled"]);
run([`DELETE FROM campaigns WHERE name = 'Opt-out first'`, `DELETE FROM sms_optout WHERE phone = '3055500504'`]);
const sv = await (await fetch(`http://localhost:${PORT}/admin/campaign`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "Drip test", body: "Hi {first}, test promo", audience: { stages: ["d7"] }, mode: "now", batch: 10, gap_min: 15 }) })).json();
eq("a campaign saves with its batch size and wait", [sv.success, sv.status], [true, "sending"]);
const sent = () => run([`SELECT COUNT(*) FROM campaign_sends`])[0][0][0];
await tick();
eq("the first batch is only 10 texts", sent(), 10);
await tick();
eq("the next run waits instead of sending more", sent(), 10);
run([`UPDATE campaigns SET last_batch_at = datetime('now','-20 minutes')`]);
await tick();
eq("after the wait the next batch of 10 goes out", sent(), 20);
run([`UPDATE campaigns SET last_batch_at = datetime('now','-20 minutes')`]);
await tick();
eq("the last batch finishes the campaign", [sent(), run([`SELECT status FROM campaigns`])[0][0][0]], [26, "sent"]);
// the message goes out exactly as written: no opt-out line is added to it
const sentBody = run([`SELECT body FROM messages WHERE body LIKE 'Hi Drip%' LIMIT 1`])[0];
eq("a blast is sent exactly as written, nothing added", sentBody.length ? sentBody[0][0] : "(not logged)", "Hi Drip, test promo");
// the fourth text waits 96 hours after the third, then goes out
eq("until 96 hours pass after the third text nothing more is sent", run([`SELECT COUNT(*) FROM messages WHERE lead_id=502`])[0][0][0], 3);
run([`UPDATE leads SET created_at=datetime('now','-150 hours') WHERE id=502`, `UPDATE automation_runs SET at=datetime('now','-150 hours') WHERE lead_id=502`, `UPDATE automation_runs SET at=datetime('now','-97 hours') WHERE lead_id=502 AND step_id=(SELECT s.id FROM automation_steps s JOIN automations a ON a.id=s.automation_id WHERE a.name LIKE 'New lead intro%' AND s.pos=2)`, `UPDATE dial_settings SET v=datetime('now','-10 days') WHERE k='auto_since'`]);
await tick();
const fourth = run([`SELECT body FROM messages WHERE lead_id=502 ORDER BY id`])[0].map(r => r[0]);
eq("96 hours after the third text the fourth goes out", [fourth.length, fourth[3]], [4, "Hey Came, Bronson with Divine Detailers. If you are no longer interested in our ceramic coating special I can take you off our list. Let me know if this is still something you are looking at getting done."]);
// the fifth and final text goes out 9 days after the lead came in
eq("the final text waits for day 9", run([`SELECT COUNT(*) FROM messages WHERE lead_id=502`])[0][0][0], 4);
run([`UPDATE leads SET created_at=datetime('now','-220 hours') WHERE id=502`]);
await tick();
const fifth = run([`SELECT body FROM messages WHERE lead_id=502 ORDER BY id`])[0].map(r => r[0]);
eq("on day 9 the final text goes out with the prices and the texting number", [fifth.length, fifth[4]], [5, "Hey Came, I know it's been a couple days but wanted to check in & see if you were still thinking about getting a ceramic coating done? If you book for this week or the next we'll give you an extra $50 off. 5 year Ceramic Coating for $649 (Normally $1199) or our 8 year Ceramic Coating for $849 (normally $1499). Want me to get you in? - Bronson, Divine Detailers (305) 555-0000"]);
eq("no sixth text is ever sent", (await (async () => { await tick(); return run([`SELECT COUNT(*) FROM messages WHERE lead_id=502`])[0][0][0]; })()), 5);
// a lead that joins late (here: aged out of Contacted) is never sent a burst of old texts: the old steps are skipped, the final text waits for its day
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (508,'quote','Joined Late','3055500508','Ceramic Coating','aged',400,datetime('now','-200 hours'),1)`]);
await tick();
eq("a late joiner gets none of the old texts", [run([`SELECT COUNT(*) FROM messages WHERE lead_id=508`])[0][0][0], run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=508 AND status LIKE 'skipped%'`])[0][0][0]], [0, 4]);
run([`UPDATE leads SET created_at=datetime('now','-220 hours') WHERE id=508`]);
await tick();
const late = run([`SELECT body FROM messages WHERE lead_id=508 ORDER BY id`])[0].map(r => r[0]);
eq("then on day 9 only the final text goes out", [late.length, /^Hey Joined, I know it's been a couple days/.test(late[0] || "")], [1, true]);
// a lead who replied is left to a person: nothing more is sent
run([`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent) VALUES (507,'quote','Replied Early','3055500507','Ceramic Coating','new',400,datetime('now','-49 hours'),1)`, `INSERT INTO messages (lead_id,phone,direction,body,status,sid,by_user,auto,is_read) VALUES (507,'3055500507','in','yes still interested','received','SMr507','',0,0)`]);
await tick();
eq("a lead who replied gets no automatic text", run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=507`])[0][0][0], 0);
// who the follow-up sequence never texts: paused by hand, has an appointment, or has moved forward in the pipeline (even if it later slid back)
const mk = (id, extra = "", stage = "new") => `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,sms_consent${extra ? "," + extra[0] : ""}) VALUES (${id},'quote','Skip ${id}','30555006${id}','Ceramic Coating','${stage}',600,datetime('now'),1${extra ? "," + extra[1] : ""})`;
run([mk(509, ["no_auto", "1"]), mk(510, ["appt_at", "'2026-12-20T10:00'"]), mk(511, null, "aged"), `INSERT INTO stage_log (lead_id, from_stage, to_stage, reason, by_user) VALUES (511,'new','booked','Moved','bronson')`, mk(512), mk(513), mk(514), `INSERT INTO stage_log (lead_id, from_stage, to_stage, reason, by_user) VALUES (514,'new','quoted','Moved','bronson')`]);
const apiLead = async body => (await fetch(`http://localhost:${PORT}/admin/lead`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const paused = await apiLead({ id: 513, no_auto: true });
const info513 = await (await fetch(`http://localhost:${PORT}/admin/dialer/lead?id=513`, { headers: { cookie } })).json();
eq("the pause switch saves and shows on the lead", [paused.success, info513.lead.no_auto, (info513.activity || []).some(a => /Automatic texts paused/.test(a.reason || ""))], [true, 1, true]);
await tick();
const runsOf = id => run([`SELECT COUNT(*) FROM automation_runs WHERE lead_id=${id}`])[0][0][0];
eq("paused, with an appointment, or progressed earlier: no automatic texts", [runsOf(509), runsOf(510), runsOf(511), runsOf(513)], [0, 0, 0, 0]);
eq("a normal lead in the same run is texted", runsOf(512), 2);
await apiLead({ id: 513, no_auto: false });
await tick();
eq("resuming a paused lead lets the sequence start", runsOf(513), 2);
await tick();
eq("a quoted lead (no deposit or appointment) is still texted", runsOf(514), 2);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
