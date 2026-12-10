import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const D = process.env.D, PORT = process.env.PORT, B = `http://localhost:${PORT}`;
const cookie = readFileSync(join(D, "cj"), "utf8").split("\n").map(l => l.replace("#HttpOnly_", "").split("\t")).filter(a => a.length >= 7).map(a => `${a[5]}=${a[6]}`).join("; ");
const get = async p => (await fetch(B + p, { headers: { cookie } })).json();
const post = async (p, body) => (await fetch(B + p, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const T = `http://127.0.0.1:${PORT}`; // Twilio calls the public host, not the CRM host
const twilio = async (path, f) => { const url = T + path; let data = url; for (const k of Object.keys(f).sort()) data += k + f[k]; return (await fetch(url, { method: "POST", headers: { "x-twilio-signature": createHmac("sha1", "tok").update(data).digest("base64"), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f) })).status; };
// find the database file that has the leads table
const files = []; (function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith(".sqlite") && files.push(p); } })(join(D, "state"));
const py = `
import sqlite3,sys,json
for f in ${JSON.stringify(files)}:
    c=sqlite3.connect(f)
    try: c.execute("SELECT 1 FROM stage_log LIMIT 1")
    except Exception: continue
    for sql in json.loads(sys.stdin.read()): c.execute(sql)
    c.commit(); break
`;
const sql = list => execFileSync("python3", ["-c", py], { input: JSON.stringify(list) });
const ts = minAgo => `datetime('now','-${minAgo} minutes')`;
const month = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 7); // Eastern days, like the scorecard
// ---- the known data. minutes are minutes ago.
const S = [];
const lead = (id, name, mins, extra = "") => S.push(`INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,contacted${extra ? "," + extra[0] : ""}) VALUES (${id},'quote','${name}','30555501${id}0','Window Tint','new',0,${ts(mins)},0${extra ? "," + extra[1] : ""})`);
lead(101, "A Meta booked", 300, ["utm_medium", "'paid_social'"]);
lead(102, "B Meta talked", 180, ["utm_medium", "'paid_social'"]);
lead(103, "C Google never called", 120, ["gclid", "'x'"]);
lead(104, "D Organic wrong number", 60);
const call = (lead, minsAgo, dur, tw, talk, by = "bronson") => { // one dial: a log line + a call row
  const m = `${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, "0")}`;
  S.push(`INSERT INTO stage_log (lead_id,from_stage,to_stage,reason,by_user,at) VALUES (${lead},'new','new','Called (in-app dialer): ${dur ? m : "not connected"}','${by}',${ts(minsAgo)})`);
  S.push(`INSERT INTO dial_calls (lead_id,call_sid,duration,by_user,started_at,tw_status,talk,src,logged) VALUES (${lead},'CA${String(lead).padStart(3, "0")}${String(minsAgo).padStart(3, "0")}${"0".repeat(26)}',${dur},'${by}',${ts(minsAgo)},'${tw}',${talk},'twilio',2)`);
};
const res = (lead, minsAgo, r) => S.push(`INSERT INTO stage_log (lead_id,from_stage,to_stage,reason,by_user,at) VALUES (${lead},'new','new','Call result: ${r}','bronson',${ts(minsAgo)})`);
// A: call at lead+2min (no answer), then at lead+60min a 5 minute conversation that booked $800. One text before booking.
call(101, 298, 0, "no-answer", 0); res(101, 298, "No answer");
S.push(`INSERT INTO messages (lead_id,phone,direction,body,status,sid,by_user,auto,is_read) VALUES (101,'3055550101','out','hi','sent','','bronson',0,1)`);
S.push(`UPDATE messages SET at=${ts(280)} WHERE lead_id=101`);
call(101, 240, 300, "completed", 300); res(101, 240, "Booked");
S.push(`UPDATE leads SET stage='booked',value=800,appt_at='2030-01-01T10:00',contacted=1 WHERE id=101`);
S.push(`INSERT INTO stage_log (lead_id,from_stage,to_stage,reason,by_user,at) VALUES (101,'new','booked','Booked (appointment)','bronson',${ts(239)})`);
// B: first call 10 minutes after the form, a 200 second conversation, no booking yet
call(102, 170, 200, "completed", 200); res(102, 170, "Answered");
// C: never called. D: called 4 minutes after the form, 0 seconds, wrong number
call(104, 56, 0, "no-answer", 0); res(104, 56, "Wrong number");
S.push(`INSERT INTO ad_spend2 (month,channel,amount) VALUES ('${month}','meta',3000) ON CONFLICT(month,channel) DO UPDATE SET amount=3000`);
sql(S);

let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: got ${JSON.stringify(got)}${ok ? "" : ", want " + JSON.stringify(want)}`); };
const near = (name, got, want, tol = 0.06) => { const ok = got != null && Math.abs(got - want) <= tol; if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: got ${got}${ok ? "" : ", want about " + want}`); };

// ---- the numbers worked out by hand
const sc = await get("/admin/scorecard?days=30");
const a = sc.activity, c = sc.cohort, q = sc.quality;
eq("calls placed in period", a.dials, 4);
eq("picked up (Twilio completed with talk time)", a.picked_up, 2);
eq("pick-up rate %", a.pickup_rate, 50);
eq("conversations (results that count)", a.conversations, 2);
eq("conversation rate % of calls", a.conversation_rate, 50);
eq("average talk seconds", a.avg_talk_secs, 250);
eq("bookings in period", a.bookings, 1);
eq("calls per booking (period)", a.dials_per_booking, 4);
eq("leads in range", c.leads, 4);
eq("leads called", c.called, 3);
eq("leads never called", c.never_called, 1);
eq("median speed to lead (sec)", c.speed_median_secs, 240);
eq("called within 5 min %", c.within_5min, 50);
eq("leads reached", c.reached, 2);
near("contact rate % (2 of 3 called)", c.contact_rate, 66.7);
near("calls per called lead", c.dials_per_lead, 1.3);
eq("calls to reach (A took 2, B took 1)", c.dials_to_reach, 1.5);
eq("booked leads", c.booked, 1);
eq("booked rate %", c.booked_rate, 25);
eq("revenue", c.revenue, 800);
eq("calls per booking (cohort)", c.dials_per_booking, 2);
eq("touchpoints per booking (2 calls + 1 text)", c.touchpoints_per_booking, 3);
// ad spend: the month's 3000 spread over the days of the last 30 that fall in this month
const today = new Date(); const dim = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
const etDay = d => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const inMonth = new Set(Array.from({ length: 30 }, (_, i) => etDay(new Date(Date.now() - i * 864e5))).filter(d => d.slice(0, 7) === month)).size; // distinct days: a 24-hour step lands on the same day twice when the clocks change
const spend = 3000 * Math.min(inMonth, dim) / dim;
near("meta spend in range", sc.cost.meta.spend, spend, 2);
eq("paid leads (2 meta)", sc.cost.meta.leads, 2);
eq("paid booked", sc.cost.meta.booked, 1);
near("cost per booked job = spend / 1", sc.cost.meta.cost_per_booking, spend, 1);
near("ROAS = 800 / spend", sc.cost.meta.roas, 800 / spend, 0.02);
eq("data check: no booking price missing", q.booked_without_price, 0);

// ---- disposition rules
const book = await post("/admin/outcome", { id: 102, outcome: "Booked" });
eq("Booked refused without appointment and price", [book.success, book.need], [false, "booking"]);
const ni = await post("/admin/outcome", { id: 102, outcome: "Not interested" });
eq("Not interested refused without a reason", [ni.success, ni.need], [false, "reason"]);
const na = await post("/admin/outcome", { id: 103, outcome: "No answer" });
eq("No answer accepted", na.success, true);
sql([`SELECT 1`]);
const sr = await get("/admin/scorecard?days=30");
eq("scorecard still answers after changes", sr.success, true);

// ---- Twilio reports a call the browser never logged
const sid = "CA" + "e".repeat(32);
eq("Twilio callback accepted", await twilio(`/api/twilio/voice/status?lead=103&p=${sid}&u=bronson`, { CallStatus: "completed", CallDuration: "90" }), 204);
eq("unsigned callback refused", (await fetch(`${T}/api/twilio/voice/status?lead=103&p=${sid}`, { method: "POST", body: new URLSearchParams({ CallStatus: "completed" }) })).status, 403);
await twilio(`/api/twilio/voice/status?lead=103&p=${sid}&u=bronson`, { CallStatus: "completed", CallDuration: "90" }); // Twilio retries: must not double count
const sc2 = await get("/admin/scorecard?days=30");
eq("exactly one new call counted after a repeated callback", sc2.activity.dials, 5);

// ---- calls TO the CRM number
const twilioBody = async (path, f) => { const url = T + path; let data = url; for (const k of Object.keys(f).sort()) data += k + f[k]; const r = await fetch(url, { method: "POST", headers: { "x-twilio-signature": createHmac("sha1", "tok").update(data).digest("base64"), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f) }); return { status: r.status, text: await r.text() }; };
const inc = await twilioBody("/api/twilio/voice/incoming", { From: "+13055558899", To: "+13055550000", CallSid: "CA" + "f".repeat(32) });
eq("incoming call rings the CRM dialer first, not the cell yet", [inc.status, inc.text.includes("<Client><Identity>bronson</Identity>"), inc.text.includes("+13055557777")], [200, true, false]);
const newLead = (await get("/admin/calendar/find?q=305")).leads.find(l => String(l.phone).includes("8899"));
eq("an unknown caller becomes a lead", !!newLead, true);
const lid = newLead ? newLead.id : 0;
const end1 = await twilioBody(`/api/twilio/voice/incoming-end?lead=${lid}&s=1`, { DialCallStatus: "no-answer", DialCallDuration: "0" });
eq("not answered in the CRM: the cell rings next", [end1.status, end1.text.includes("<Dial"), end1.text.includes("+13055557777"), end1.text.includes("<Record")], [200, true, true, false]);
const end1b = await twilioBody(`/api/twilio/voice/incoming-end?lead=${lid}&s=2`, { DialCallStatus: "no-answer", DialCallDuration: "0" });
eq("not answered on the cell either: AI-voice voicemail", [end1b.status, end1b.text.includes("<Record"), end1b.text.includes("Polly.Matthew-Neural"), end1b.text.includes("Divine Detailers")], [200, true, true, true]);
eq("voicemail callback saved", await twilio(`/api/twilio/voice/voicemail?lead=${lid}`, { RecordingSid: "RE" + "a".repeat(32), RecordingDuration: "14" }), 204);
const end2 = await twilioBody(`/api/twilio/voice/incoming-end?lead=${lid}&s=1`, { DialCallStatus: "completed", DialCallDuration: "75" });
eq("answered call just hangs up", end2.text.includes("<Hangup/>") && !end2.text.includes("<Record"), true);
const scr0 = await twilioBody("/api/twilio/voice/screen", { CallSid: "CA" + "7".repeat(32) }), scr1 = await twilioBody("/api/twilio/voice/screen", { Digits: "1" }), scr2 = await twilioBody("/api/twilio/voice/screen", { Digits: "5" });
eq("the cell leg asks you to press 1, and only 1 connects", [scr0.text.includes("<Gather") && scr0.text.includes("Press 1"), !scr1.text.includes("Hangup") && !scr1.text.includes("Gather"), scr2.text.includes("<Hangup/>"), end1.text.includes("/api/twilio/voice/screen")], [true, true, true, true]);
eq("unsigned incoming refused", (await fetch(`${T}/api/twilio/voice/incoming`, { method: "POST", body: new URLSearchParams({ From: "+13055558899" }) })).status, 403);

// ---- smart queue: who to call next
sql([
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at,follow_up,follow_up_date) VALUES (201,'quote','Due Callback','3055500201','Window Tint','contacted',400,datetime('now','-10 days'),'Call back',date('now','-1 day'))`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (202,'quote','Brand New','3055500202','Window Tint','new',400,datetime('now','-5 minutes'))`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (203,'quote','Tried Just Now','3055500203','Window Tint','new',400,datetime('now','-3 days'))`,
  `INSERT INTO dial_calls (lead_id,call_sid,duration,by_user,started_at,tw_status,talk,src,logged) VALUES (203,'CA${"9".repeat(32)}',0,'bronson',datetime('now','-30 minutes'),'no-answer',0,'twilio',2)`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (204,'quote','Untouched Older','3055500204','Window Tint','new',400,datetime('now','-5 days'))`,
]);
const qd = await get("/admin/dialer/queue"), order = (qd.leads || []).map(l => l.id), pos = id => order.indexOf(id);
eq("queue is ranked and shows why", !!(qd.leads[0] && qd.leads[0].rank && qd.leads[0].rank.why), true);
eq("a due callback and a brand new lead are at the top (a caller who just rang is also new)", [pos(201) < 3, pos(202) < 3, pos(201) < pos(204), pos(202) < pos(204)], [true, true, true, true]);
eq("a lead tried 30 minutes ago drops below an untouched one", pos(204) < pos(203), true);
const old = (await get("/admin/dialer/queue?order=old")).leads || [];
eq("the old order is still available", old.length > 0 && !old[0].rank, true);
sql([
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (205,'quote','Quoted Old','3055500205','Ceramic Coating','quoted',600,datetime('now','-9 days'))`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (206,'quote','Deposit Waiting','3055500206','Ceramic Coating','deposit',600,datetime('now','-4 days'))`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (207,'quote','Lost One','3055500207','Ceramic Coating','lost',600,datetime('now','-4 days'))`,
]);
const all = (await get("/admin/dialer/queue?mode=smart")).leads || [], ids = all.map(l => l.id), stages = new Set(all.map(l => l.stage));
eq("Smart mode combines every open pipeline stage in one ranked list", [stages.has("new"), stages.has("quoted"), stages.has("deposit"), ids.includes(207), !!(all[0] && all[0].rank)], [true, true, true, false, true]);
const pg1 = await (await fetch(B + "/admin/pipeline", { headers: { cookie } })).text(), pg2 = await (await fetch(B + "/admin/dialer", { headers: { cookie } })).text();
eq("every owner page can ring the CRM, the dialer has its own phone", [pg1.includes('id="pbx"'), pg2.includes('id="pbx"')], [true, false]);
// ---- which of our numbers a call goes out from
sql([
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (401,'quote','First Timer','3055500401','Window Tint','new',400,datetime('now','-1 hour'))`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (402,'quote','Retry Lead','3055500402','Window Tint','new',400,datetime('now','-2 days'))`,
  `INSERT INTO dial_calls (lead_id,call_sid,duration,by_user,started_at,tw_status,talk,src,logged,from_num) VALUES (402,'CA${"1".repeat(32)}',0,'bronson',datetime('now','-1 day'),'no-answer',0,'twilio',2,'+13055550000')`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (403,'quote','Reached On Two','3055500403','Window Tint','contacted',400,datetime('now','-3 days'))`,
  `INSERT INTO dial_calls (lead_id,call_sid,duration,by_user,started_at,tw_status,talk,src,logged,from_num) VALUES (403,'CA${"2".repeat(32)}',120,'bronson',datetime('now','-1 day'),'completed',120,'twilio',2,'+13055550002')`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (404,'quote','Texted Us','3055500404','Window Tint','contacted',400,datetime('now','-3 days'))`,
  `INSERT INTO dial_calls (lead_id,call_sid,duration,by_user,started_at,tw_status,talk,src,logged,from_num) VALUES (404,'CA${"3".repeat(32)}',0,'bronson',datetime('now','-1 day'),'no-answer',0,'twilio',2,'+13055550002')`,
  `INSERT INTO messages (lead_id,phone,direction,body,status,sid,by_user,auto,is_read,at) VALUES (404,'3055500404','in','call me in 5','received','SM${"4".repeat(32)}','',0,0,datetime('now','-2 days'))`,
  `INSERT INTO leads (id,type,name,phone,service,stage,value,created_at) VALUES (405,'quote','Reached On Resting','3055500405','Window Tint','contacted',400,datetime('now','-3 days'))`,
  `INSERT INTO lead_numbers (lead_id,num,kind) VALUES (405,'+13055550001','reach')`,
]);
const dialFrom = async (id, n) => { const r = await twilioBody("/api/twilio/voice", { leadId: String(id), To: "30555004" + String(id).slice(1), CallSid: "CA" + String(n).repeat(32), From: "client:bronson" }); const m = /callerId="([^"]+)"/.exec(r.text); return m ? m[1] : r.text.slice(0, 80); };
const MAIN = "+13055550000", P1 = "+13055550001", P2 = "+13055550002";
eq("first call goes out from the main number", await dialFrom(401, "a"), MAIN);
const retry = await dialFrom(402, "b");
eq("a retry rotates to one of the other numbers", [retry !== MAIN, [P1, P2].includes(retry)], [true, true]);
eq("a lead we reached is called from the number we reached them on", await dialFrom(403, "c"), P2);
eq("a lead who texted recently is called from the main number", await dialFrom(404, "d"), MAIN);
sql([`INSERT INTO number_health (num, level, at) VALUES ('+13055550001', 2, datetime('now')) ON CONFLICT(num) DO UPDATE SET level = 2`]);
eq("if the number we reached them on is resting, the main number is used", await dialFrom(405, "e"), MAIN);
const fr = await get("/admin/dialer/from?id=402");
eq("the dialer can show which number it will use and why", [fr.success, typeof fr.why, fr.multi], [true, "string", true]);
// Meta Instant Form leads: a Zap can pass the offer price and name
const metaPost = async body => (await fetch(`${T}/api/meta?key=testkey`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const m1 = await metaPost({ lead_id: "L695", full_name: "Offer Seven", phone_number: "3055500695", service: "Window Tint", value: "695", offer: "$695 tint offer", form_name: "Tint 695" });
const m2 = await metaPost({ lead_id: "L000", full_name: "Offer Default", phone_number: "3055500696", service: "Window Tint" });
const mq = (await get("/admin/dialer/queue?mode=smart")).leads || [], mv = Object.fromEntries(mq.map(l => [String(l.phone), [l.phone, l.value, l.message || ""]]));
eq("a Meta lead takes the offer price a Zap passes", [m1.success, mv["3055500695"] && mv["3055500695"][1], /offer: \$695 tint offer/i.test(mv["3055500695"] ? mv["3055500695"][2] : ""), /Value: 695/.test(mv["3055500695"] ? mv["3055500695"][2] : "")], [true, 695, true, false]);
const m3 = await metaPost({ lead_id: "LT1", full_name: "Timing Lead", phone_number: "3055500697", service: "Ceramic Coating", value: "695", "When they are looking to book?": "Within 2 weeks" });
eq("without a price the service default is used", [m2.success, mv["3055500696"] && mv["3055500696"][1] > 0], [true, true]);
// auto-dial is permanently off: even with AUTO_DIAL=1 a new lead rings nobody and leaves no auto-dial trace
await new Promise(r => setTimeout(r, 1500));
const adId = (mq.find(l => String(l.phone) === "3055500695") || {}).id, adInfo = adId ? await get("/admin/dialer/lead?id=" + adId) : {};
eq("a new lead triggers no automatic dial, even with AUTO_DIAL=1", [!!adId, (adInfo.activity || []).some(a => /auto-dial/i.test(a.reason || ""))], [true, false]);
const leadsHtml = await (await fetch(B + "/admin", { headers: { cookie } })).text();
eq("the lead card shows when they want to book", [m3.success, leadsHtml.includes("<label>Wants to book</label>Within 2 weeks")], [true, true]);
eq("the lead card shows the offer by name, not the raw form/ad line", [leadsHtml.includes("<label>Offer</label>$695 tint offer"), /&ldquo;[^<]*form name:/i.test(leadsHtml)], [true, false]);
// a task typed by hand (what to do + the day) is saved on the lead
const tkId = (mq.find(l => String(l.phone) === "3055500695") || {}).id;
const tkSave = await post("/admin/lead", { id: tkId, task: "Call back about the quote", follow_date: "2026-12-20" });
const tkLead = (await get("/admin/dialer/lead?id=" + tkId)).lead || {};
eq("a task's text and day are saved on the lead", [tkSave.success, tkLead.follow_up, tkLead.follow_up_date], [true, "Call back about the quote", "2026-12-20"]);
// upsells: Window Tint is on the list, and each ticked upsell can carry extra revenue
const up1 = await post("/admin/lead", { id: tkId, upsells: ["tint", "glass"], upsell_amts: { tint: 300, glass: 150, ppf: 999 } });
const upLead = (await get("/admin/dialer/lead?id=" + tkId)).lead || {};
eq("an upsell list with extra dollars is saved (an unticked upsell's dollars are dropped)", [up1.success, upLead.upsells, JSON.parse(upLead.upsell_amts || "{}")], [true, "glass,tint", { glass: 150, tint: 300 }]);
const up2 = await post("/admin/lead", { id: tkId, upsells: ["tint"], upsell_amts: { tint: 300 } });
const upLead2 = (await get("/admin/dialer/lead?id=" + tkId)).lead || {};
eq("unticking an upsell removes its dollars", [up2.success, upLead2.upsells, JSON.parse(upLead2.upsell_amts || "{}")], [true, "tint", { tint: 300 }]);
const scUpsellCard = await get("/admin/scorecard?days=30");
eq("the scorecard reports upsell numbers", [scUpsellCard.success, "upsell_rev" in scUpsellCard.cohort, "avg_upsell" in scUpsellCard.cohort, "upsell_rate" in scUpsellCard.cohort], [true, true, true, true]);
const upRep = await get("/admin/upsells/data?days=30");
eq("the upsell report loads with its sections", [upRep.success, !!upRep.cur, Array.isArray(upRep.types), Array.isArray(upRep.campaigns), Array.isArray(upRep.notes)], [true, true, true, true, true]);
const upPage = await (await fetch(B + "/admin/upsells", { headers: { cookie } })).text();
eq("the upsell report page is part of the Reports tabs", [upPage.includes("<title>Upsells"), upPage.includes('href="/admin/upsells"')], [true, true]);
const dashC = await get("/admin/dashboard/data?from=2026-01-01&to=2026-01-31"), dashP = await get("/admin/dashboard/data?days=7");
eq("the dashboard takes a custom date range (and the presets still work)", [dashC.success, dashC.custom, dashC.start, dashC.end, dashC.days, dashP.custom, dashP.days], [true, true, "2026-01-01", "2026-01-31", 31, false, 7]);
// phones: the browser phone and in-browser dialing stay off, the pages know they are on a phone
eq("pages carry the phone check, and the browser phone skips phones", [leadsHtml.includes("window.IS_MOBILE"), pg1.includes("window.IS_MOBILE||") || pg1.includes("window.self!==window.top||window.IS_MOBILE")], [true, true]);
// a crash shows a plain page with a reference and is recorded for the owner
const boom = await fetch(B + "/admin/errors?test=1", { headers: { cookie } }), boomText = await boom.text(), errLog = await get("/admin/errors");
eq("a crashing page shows a friendly page, not Cloudflare's error", [boom.status, boomText.includes("Something went wrong"), boomText.includes("reference")], [500, true, true]);
eq("the crash is recorded with its message", [errLog.success, !!(errLog.errors[0] && /Test error/.test(errLog.errors[0].msg)), errLog.errors[0] && boomText.includes(errLog.errors[0].ref)], [true, true, true]);
const mdl = await get("/admin/rank/model?fresh=1");
eq("the model reports what it learned", [mdl.success, typeof mdl.model.pb0, mdl.model.haz.length], [true, "number", 8]);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
