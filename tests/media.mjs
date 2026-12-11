// Pictures on texts: send one (uploaded, fetched by Twilio from /m/<id>), receive one (kept, shown through the CRM). Run with: bash tests/media.sh
import http from "node:http";
import crypto from "node:crypto";
const PORT = process.env.PORT || 8887, STUB = 9881, T = `http://127.0.0.1:${PORT}`, B = `http://localhost:${PORT}`, TOKEN = "tok";
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: got ${JSON.stringify(got)}${ok ? "" : ", want " + JSON.stringify(want)}`); };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const seen = { sends: [], mediaAuth: "" };
http.createServer((q, r) => { let b = ""; q.on("data", c => b += c); q.on("end", () => {
  if (q.url.includes("/Messages.json")) { seen.sends.push(b); r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ sid: "SMtest" + seen.sends.length, status: "queued" })); }
  if (q.url.startsWith("/media/")) { seen.mediaAuth = q.headers.authorization || ""; r.setHeader("content-type", "image/png"); return r.end(PNG); }
  r.statusCode = 404; r.end("no"); }); }).listen(STUB);
const wait = ms => new Promise(r => setTimeout(r, ms));
const login = await fetch(`${B}/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "username=bronson&password=pw", redirect: "manual" });
const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, "content-type": "application/json" };
await fetch(`${T}/api/meta?key=k`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lead_id: "m1", full_name: "Pic Test", phone_number: "3055558801", service: "Ceramic Coating" }) });
const dataUrl = "data:image/png;base64," + PNG.toString("base64");
const up = await (await fetch(`${B}/admin/media/upload`, { method: "POST", headers: H, body: JSON.stringify({ data: dataUrl }) })).json();
eq("a picture uploads", [up.success, /^[a-f0-9]{24}$/.test(up.id || ""), up.type], [true, true, "image/png"]);
const bad = await (await fetch(`${B}/admin/media/upload`, { method: "POST", headers: H, body: JSON.stringify({ data: "data:text/html;base64,PGI+" }) })).json();
eq("a file that is not a picture is refused", bad.success, false);
const sent = await (await fetch(`${B}/admin/msg`, { method: "POST", headers: H, body: JSON.stringify({ id: 1, body: "Here is the quote", media: [up.id] }) })).json();
const form = new URLSearchParams(seen.sends[0] || "");
eq("the text goes to Twilio with the picture address", [sent.success, form.get("Body"), form.getAll("MediaUrl").length, (form.get("MediaUrl") || "").endsWith("/m/" + up.id)], [true, "Here is the quote", 1, true]);
const pub = await fetch(`${T}/m/${up.id}`);
eq("Twilio can fetch the picture without signing in", [pub.status, pub.headers.get("content-type"), Buffer.from(await pub.arrayBuffer()).equals(PNG)], [200, "image/png", true]);
const nf = await fetch(`${T}/m/${"0".repeat(24)}`);
eq("a wrong picture address gives not found", nf.status, 404);
const only = await (await fetch(`${B}/admin/msg`, { method: "POST", headers: H, body: JSON.stringify({ id: 1, body: "", media: [up.id] }) })).json();
eq("a picture with no words can be sent", only.success, true);
// inbound picture, signed the way Twilio signs it
const params = { MessageSid: "MMin1", From: "+13055558801", To: "+13055550000", Body: "", NumMedia: "1", MediaUrl0: `http://127.0.0.1:${STUB}/media/ME1`, MediaContentType0: "image/png" };
let data = `http://127.0.0.1:${PORT}/api/twilio/sms`; for (const k of Object.keys(params).sort()) data += k + params[k];
const sig = crypto.createHmac("sha1", TOKEN).update(data).digest("base64");
const inr = await fetch(`${T}/api/twilio/sms`, { method: "POST", headers: { "x-twilio-signature": sig, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
eq("an incoming picture text is accepted", inr.status, 200);
const th = await (await fetch(`${B}/admin/thread?id=1`, { headers: H })).json();
const msgs = th.messages || [], pin = msgs.find(m => m.direction === "in");
eq("the thread lists the pictures (types only, no addresses)", [msgs.filter(m => (m.media || []).length).length, pin && pin.media, JSON.stringify(th).includes("127.0.0.1:" + STUB)], [3, ["image/png"], false]);
const g = await fetch(`${B}/admin/mediaget?m=${pin.id}&i=0`, { headers: H });
eq("their picture is shown through the CRM with the Twilio login", [g.status, g.headers.get("content-type"), Buffer.from(await g.arrayBuffer()).equals(PNG), seen.mediaAuth.startsWith("Basic ")], [200, "image/png", true, true]);
const og = await fetch(`${B}/admin/mediaget?m=${msgs.find(m => m.direction === "out" && m.media.length).id}&i=0`, { headers: H });
eq("our picture is shown too", [og.status, og.headers.get("content-type")], [200, "image/png"]);
const noauth = await fetch(`${B}/admin/mediaget?m=${pin.id}&i=0`, { redirect: "manual" });
eq("the CRM picture address needs a sign-in", noauth.status === 200, false);
const list = await (await fetch(`${B}/admin/threads`, { headers: H })).json();
eq("the thread list says [Picture] for a picture-only text", (list.threads[0] || {}).last_body, "[Picture]");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
