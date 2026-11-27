// Security regression suite: authn/authz, injection, fuzzing, file handling, secret leakage, headers, audit coverage.
// Optional: PROD_URL=http://127.0.0.1:8788 (a second `wrangler dev --var APP_ENV:production`) also checks CSRF/Origin enforcement.
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
let passed = 0, failed = 0;
class Client {
  cookie = ""; lastHeaders = null;
  async req(method, path, body, o = {}) {
    const res = await fetch((o.base ?? BASE) + path, { method, headers: { ...(o.raw ? {} : { "Content-Type": "application/json" }), ...(this.cookie ? { Cookie: this.cookie } : {}), ...(o.headers ?? {}) }, body: o.raw ? body : body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const sc = res.headers.get("set-cookie"); if (sc) { this.cookie = sc.split(";")[0]; this.setCookie = sc; }
    const ct = res.headers.get("content-type") ?? ""; let data = null;
    if (ct.includes("json")) { try { data = await res.json(); } catch {} } else data = Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  get = (p, o) => this.req("GET", p, undefined, o); post = (p, b = {}, o) => this.req("POST", p, b, o); put = (p, b, o) => this.req("PUT", p, b, o); del = (p, o) => this.req("DELETE", p, undefined, o); patch = (p, b, o) => this.req("PATCH", p, b, o);
}
const check = (n, c, x = "") => { if (c) { passed++; console.log(`  ✓ ${n}`); } else { failed++; console.log(`  ✗ ${n} ${x}`); } };
const section = (t) => console.log(`\n${t}`);
const PW = "Str0ngPassw0rd!", sfx = Date.now() % 100000;
const admin = new Client(), emp = new Client(), emp2 = new Client(), anon = new Client();
let r = await admin.post("/api/auth/login", { email: "admin@webjal.test", password: PW });
if (r.status !== 200) r = await admin.post("/api/auth/setup", { setupKey: process.env.SETUP_KEY ?? "test-setup-key-123", name: "Admin", email: "admin@webjal.test", password: PW });
r = await admin.post("/api/users", { name: "Sec Emp", email: `secemp${sfx}@webjal.test`, role: "employee", password: PW }); const empId = r.data.user.id;
r = await admin.post("/api/users", { name: "Sec Emp2", email: `secemp2${sfx}@webjal.test`, role: "employee", password: PW });
await emp.post("/api/auth/login", { email: `secemp${sfx}@webjal.test`, password: PW });
await emp2.post("/api/auth/login", { email: `secemp2${sfx}@webjal.test`, password: PW });

section("Authentication: every protected route rejects anonymous callers");
const protectedRoutes = [
  ["GET", "/api/auth/me"], ["GET", "/api/auth/sessions"], ["POST", "/api/auth/change-password"], ["GET", "/api/users"], ["POST", "/api/users"], ["GET", "/api/leads"], ["POST", "/api/leads"], ["GET", "/api/leads/1"], ["DELETE", "/api/leads/1"],
  ["GET", "/api/clients"], ["POST", "/api/clients"], ["GET", "/api/clients/1"], ["GET", "/api/projects"], ["POST", "/api/projects"], ["GET", "/api/projects/1"], ["GET", "/api/followups"], ["POST", "/api/followups"], ["GET", "/api/followups/summary"],
  ["GET", "/api/services"], ["POST", "/api/services"], ["GET", "/api/dashboard"], ["GET", "/api/lookups"], ["GET", "/api/search?q=ab"], ["GET", "/api/notifications"], ["GET", "/api/notifications/preferences"], ["GET", "/api/settings/followups"],
  ["GET", "/api/business"], ["GET", "/api/business/logo"], ["GET", "/api/proforma"], ["GET", "/api/tax-invoices"], ["GET", "/api/tax-invoices/1/pdf"], ["POST", "/api/tax-invoices/1/issue"], ["GET", "/api/payments"], ["POST", "/api/payments"],
  ["GET", "/api/expenses"], ["GET", "/api/expenses/summary"], ["GET", "/api/reports"], ["GET", "/api/reports/monthly_revenue?format=csv"], ["GET", "/api/admin/audit"], ["POST", "/api/admin/backups"], ["GET", "/api/admin/backups"], ["POST", "/api/documents"], ["GET", "/api/documents/1/download"],
];
const bad = []; for (const [m, p] of protectedRoutes) { const x = await anon.req(m, p, m === "GET" ? undefined : {}); if (x.status !== 401) bad.push(`${m} ${p} → ${x.status}`); }
check(`all ${protectedRoutes.length} protected routes return 401 without a session`, bad.length === 0, bad.join("; "));
r = await anon.get("/api/auth/me", { headers: { Cookie: "wj_session=deadbeef" } }); check("forged session cookie is rejected", r.status === 401);
r = await anon.post("/api/auth/setup", { setupKey: "x", name: "Evil", email: "evil@x.test", password: PW }); check("setup is closed once an admin exists", r.status === 403 || r.status === 409);

section("Authorization: employees are confined");
const adminOnly = [["GET", "/api/users"], ["POST", "/api/users"], ["PATCH", "/api/users/1"], ["POST", "/api/users/1/reset-password"], ["POST", "/api/services"], ["PUT", "/api/services/1"], ["POST", "/api/projects"], ["POST", "/api/clients"], ["POST", "/api/leads/1/convert"],
  ["GET", "/api/proforma"], ["POST", "/api/proforma"], ["GET", "/api/tax-invoices"], ["POST", "/api/tax-invoices"], ["POST", "/api/tax-invoices/1/issue"], ["POST", "/api/tax-invoices/1/cancel"], ["GET", "/api/tax-invoices/summary"],
  ["GET", "/api/payments"], ["POST", "/api/payments"], ["POST", "/api/payments/1/void"], ["GET", "/api/expenses"], ["POST", "/api/expenses"], ["DELETE", "/api/expenses/1"], ["GET", "/api/business"], ["PUT", "/api/business"], ["POST", "/api/business/logo"],
  ["GET", "/api/reports"], ["GET", "/api/reports/outstanding"], ["GET", "/api/reports/outstanding?format=pdf"], ["PUT", "/api/settings/followups"], ["GET", "/api/admin/audit"], ["POST", "/api/admin/run-checks"], ["GET", "/api/admin/backups"], ["POST", "/api/admin/backups"], ["GET", "/api/clients/1/prices"], ["DELETE", "/api/leads/1"]];
const leaks = []; for (const [m, p] of adminOnly) { const x = await emp.req(m, p, m === "GET" ? undefined : {}); if (x.status !== 403) leaks.push(`${m} ${p} → ${x.status}`); }
check(`employee gets 403 on all ${adminOnly.length} admin-only routes`, leaks.length === 0, leaks.join("; "));
r = await admin.post("/api/leads", { name: "Private Lead", assigned_to: empId }); const myLead = r.data.lead.id;
r = await admin.post("/api/leads", { name: "Someone Else's Lead" }); const otherLead = r.data.lead.id;
r = await admin.post("/api/clients", { name: "IDOR Client", state: "Delhi" }); const cl = r.data.client.id;
r = await admin.post("/api/clients", { name: "Unlinked Client", state: "Delhi" }); const unlinked = r.data.client.id;
r = await admin.post("/api/projects", { name: "IDOR Project", client_id: cl, assigned_to: empId }); const myProj = r.data.project.id;
r = await admin.post("/api/projects", { name: "Hidden Project", client_id: cl }); const hidden = r.data.project.id;
r = await admin.post("/api/followups", { lead_id: otherLead, title: "Hidden follow-up", due_date: "2030-01-01" }); const hf = r.data.followup.id;
const f = new FormData(); f.set("entity_type", "project"); f.set("entity_id", String(hidden)); f.set("file", new Blob(["secret plans"]), "plans.txt");
r = await admin.req("POST", "/api/documents", f, { raw: true }); const hiddenDoc = r.data.document.id;
for (const [name, path] of [["another employee's lead", `/api/leads/${otherLead}`], ["a project not assigned to them", `/api/projects/${hidden}`], ["a client they have no link to", `/api/clients/${unlinked}`], ["someone else's follow-up", `/api/followups/${hf}`], ["a document on a hidden project", `/api/documents/${hiddenDoc}/download`]]) {
  const x = await emp.get(path); check(`IDOR blocked: ${name}`, [403, 404].includes(x.status), String(x.status));
}
r = await emp.get("/api/leads"); check("lead list is scoped to assignment", r.data.leads.every((l) => l.assigned_to === empId));
r = await emp.put(`/api/leads/${myLead}`, { name: "Private Lead", assigned_to: 1, status: "new" }); check("mass assignment: employee can't reassign a lead", r.status === 200 && r.data.lead.assigned_to === empId);
r = await emp.patch("/api/auth/profile", { name: "Sec Emp", phone: null, theme: "light", role: "super_admin", role_id: 1, is_active: true }); r = await emp.get("/api/auth/me"); check("mass assignment: profile update can't change role", r.data.user.role === "employee");
r = await emp.put(`/api/projects/${myProj}`, { status: "in_progress", internal_notes: "x", project_value: 99999999, assigned_to: empId, client_id: 1, payment_status: "paid" }); r = await admin.get(`/api/projects/${myProj}`);
check("mass assignment: employee can't change value or payment status", r.data.project.project_value === 0 && r.data.project.payment_status === "unpaid");
r = await emp.get("/api/dashboard"); check("employee dashboard has no financial data", r.data.finance === null);
r = await emp.get(`/api/projects/${myProj}`); check("employee project view omits money", !("project_value" in r.data.project) && r.data.invoices.length === 0 && r.data.paid_amount === null);
r = await emp.get(`/api/leads/${myLead}`); r = await emp.get("/api/lookups"); check("employee lookups don't list other staff", r.data.employees.length === 1);

section("Injection resistance");
const evil = ["' OR '1'='1", "'; DROP TABLE leads; --", "%' UNION SELECT password_hash FROM users --", "\\", "%", "_", "\u0000", "a".repeat(5000)];
let sqlBad = [];
for (const q of evil) for (const p of ["/api/leads?q=", "/api/clients?q=", "/api/projects?q=", "/api/search?q=", "/api/followups?q=", "/api/tax-invoices?q=", "/api/payments?q=", "/api/expenses?q="]) {
  const x = await admin.get(p + encodeURIComponent(q)); if (x.status >= 500 || JSON.stringify(x.data).includes("pbkdf2")) sqlBad.push(`${p}${q.slice(0, 15)} → ${x.status}`);
}
check("hostile search terms never error or leak", sqlBad.length === 0, sqlBad.join("; "));
r = await admin.get("/api/leads?q=%25"); check("LIKE wildcard % is matched literally", r.data.total === 0);
for (const p of ["/api/leads?sort=name;DROP%20TABLE%20leads&dir=asc", "/api/leads?status=new'%20OR%201=1", "/api/leads?service_id=1%20OR%201=1", "/api/clients?sort=(SELECT%201)", "/api/projects?sort=1;--", "/api/expenses?category=x'--"]) { const x = await admin.get(p); check(`parameters are bound/whitelisted: ${p.slice(5, 45)}`, x.status === 200 || x.status === 400); }
r = await admin.get("/api/leads?pageSize=1"); check("database still intact after injection attempts", r.status === 200 && r.data.total > 0);
for (const p of ["/api/leads/abc", "/api/leads/1%20OR%201=1", "/api/leads/-1", "/api/leads/99999999999999999999", "/api/clients/NaN", "/api/tax-invoices/0", "/api/projects/1e3"]) { const x = await admin.get(p); check(`bad id handled cleanly: ${p.slice(5)}`, [400, 404].includes(x.status), String(x.status)); }

section("Fuzzing: malformed input never causes a 500");
const junk = [null, [], "str", 12345, { name: { $ne: 1 } }, { name: ["a"] }, { name: "x".repeat(300000) }, { name: "<script>alert(1)</script>", email: "not-an-email" }, { name: "ok", estimated_budget: -5 }, { name: "ok", estimated_budget: 1e30 }, { name: "ok", priority: "nuclear" }, { name: "ok", assigned_to: "1; DROP" }];
let fuzzBad = [];
for (const body of junk) for (const [m, p] of [["POST", "/api/leads"], ["POST", "/api/clients"], ["POST", "/api/projects"], ["POST", "/api/expenses"], ["POST", "/api/payments"], ["POST", "/api/tax-invoices"], ["POST", "/api/proforma"], ["POST", "/api/followups"], ["POST", "/api/services"]]) {
  const x = await admin.req(m, p, JSON.stringify(body)); if (x.status >= 500) fuzzBad.push(`${p} ${JSON.stringify(body).slice(0, 30)} → ${x.status}`);
}
check("valid-JSON junk bodies are rejected with 4xx", fuzzBad.length === 0, fuzzBad.slice(0, 5).join("; "));
for (const raw of ["{not json", "", "{\"a\":", "\u0000\u0001", "[".repeat(5000)]) { const x = await admin.req("POST", "/api/leads", raw); check(`broken JSON → 400 (${JSON.stringify(raw.slice(0, 12))})`, x.status === 400 || x.status === 413, String(x.status)); }
r = await admin.req("POST", "/api/leads", JSON.stringify({ name: "x".repeat(2 * 1024 * 1024) })); check("2 MB JSON body is refused (413)", r.status === 413);
r = await admin.req("POST", "/api/leads", JSON.stringify({ name: "<img src=x onerror=alert(1)>", notes: "<script>alert(1)</script>" })); const xssLead = r.data?.lead?.id;
check("script payloads are stored as inert text", r.status === 201 && r.data.lead.name === "<img src=x onerror=alert(1)>");
r = await admin.get(`/api/leads/${xssLead}`); check("API serves JSON only (no HTML context)", r.headers.get("content-type").startsWith("application/json") && r.headers.get("x-content-type-options") === "nosniff");

section("Files");
const up = (c, type, id, name, content = "x", mime = "text/plain") => { const f = new FormData(); f.set("entity_type", type); f.set("entity_id", String(id)); f.set("file", new Blob([content], { type: mime }), name); return c.req ? c.req("POST", "/api/documents", f, { raw: true }) : null; };
for (const [name, mime] of [["evil.html", "text/html"], ["evil.svg", "image/svg+xml"], ["run.exe", "application/octet-stream"], ["a.php", "text/plain"], ["a.js", "text/javascript"], ["noext", "text/plain"], ["x.pdf.exe", "application/pdf"]]) { const x = await up(admin, "project", myProj, name, "<script>alert(1)</script>", mime); check(`rejects ${name}`, x.status === 400, String(x.status)); }
r = await up(admin, "project", myProj, "../../etc/passwd.txt", "hello"); const trav = r.data?.document;
check("path traversal in filename is neutralised", r.status === 201 && !/[\\/]/.test(trav.file_name), JSON.stringify(trav));
r = await up(admin, "project", myProj, "page.pdf", "<html><script>alert(document.cookie)</script></html>", "text/html"); const pdfName = r.data.document.id;
r = await emp.get(`/api/documents/${pdfName}/download`);
check("HTML disguised as PDF is served as an attachment, nosniff, sandboxed", r.status === 200 && r.headers.get("content-disposition").startsWith("attachment") && r.headers.get("x-content-type-options") === "nosniff" && r.headers.get("content-security-policy") === "sandbox" && r.headers.get("content-type") === "application/pdf");
r = await up(admin, "lead", 1, "x.txt"); check("uploads can only target clients, projects and expenses", r.status === 400);
r = await up(admin, "project", 99999999, "x.txt"); check("upload to a missing project fails cleanly", r.status === 404);

section("Secrets and information leakage");
const probe = ["/api/auth/me", "/api/users", "/api/leads", "/api/clients", `/api/clients/${cl}`, "/api/projects", "/api/dashboard", "/api/notifications", "/api/auth/sessions", "/api/business", "/api/admin/audit?pageSize=100", "/api/lookups", "/api/payments", "/api/tax-invoices"];
const found = []; for (const p of probe) { const x = await admin.get(p); const s = JSON.stringify(x.data); for (const needle of ["password_hash", "pbkdf2$", "token_hash", "SETUP_KEY", "RESEND_API_KEY", "wj_session"]) if (s.includes(needle)) found.push(`${p}:${needle}`); }
check("no password hashes, tokens or secrets appear in any API response", found.length === 0, found.join("; "));
r = await anon.post("/api/auth/login", { email: "nobody@nowhere.test", password: "Whatever123" }); const a = r.data.error;
r = await anon.post("/api/auth/login", { email: "admin@webjal.test", password: "WrongPassword123" }); check("same error for unknown user and wrong password (no enumeration)", a === r.data.error && a === "Incorrect email or password");
r = await admin.get("/api/leads/999999"); check("errors don't expose stack traces or SQL", !/at .*\.(ts|js)|SQLITE|SELECT /i.test(JSON.stringify(r.data)));
r = await admin.req("POST", "/api/leads", JSON.stringify({ name: "x", priority: "bad" })); check("validation errors are friendly, not internal", r.status === 400 && typeof r.data.error === "string" && !/zod|ZodError/i.test(r.data.error));

section("Cookies, headers, sessions");
const c2 = new Client(); r = await c2.post("/api/auth/login", { email: "admin@webjal.test", password: PW });
check("session cookie is HttpOnly + SameSite=Lax + path /", /HttpOnly/i.test(c2.setCookie) && /SameSite=Lax/i.test(c2.setCookie) && /Path=\//.test(c2.setCookie), c2.setCookie);
check("cookie holds a random token, not user data", /^wj_session=[a-f0-9]{64}$/.test(c2.cookie));
const oldCookie = c2.cookie; const c3 = new Client(); await c3.post("/api/auth/login", { email: "admin@webjal.test", password: PW });
check("every login issues a fresh session token (no fixation)", c3.cookie !== oldCookie);
r = await admin.get("/api/leads"); const h = r.headers;
check("security headers on API responses", h.get("x-content-type-options") === "nosniff" && h.get("x-frame-options") === "SAMEORIGIN" && h.get("referrer-policy") && h.get("cache-control") === "no-store" && h.get("permissions-policy") && h.get("cross-origin-opener-policy") === "same-origin");
await c2.post("/api/auth/logout"); r = await anon.get("/api/auth/me", { headers: { Cookie: oldCookie } }); check("logout invalidates the session server-side (cookie replay fails)", r.status === 401);
const victim = new Client(); r = await admin.post("/api/users", { name: "Victim", email: `victim${sfx}@webjal.test`, role: "employee", password: PW }); const vid = r.data.user.id; await victim.post("/api/auth/login", { email: `victim${sfx}@webjal.test`, password: PW });
check("victim is signed in", (await victim.get("/api/auth/me")).status === 200);
await admin.patch(`/api/users/${vid}`, { name: "Victim", phone: null, role: "employee", is_active: false }); check("deactivating a user kills their live session instantly", (await victim.get("/api/auth/me")).status === 401);
const v2 = new Client(); await v2.post("/api/auth/login", { email: `secemp2${sfx}@webjal.test`, password: PW }); await admin.post(`/api/users/${(await admin.get("/api/users")).data.users.find((u) => u.email === `secemp2${sfx}@webjal.test`).id}/reset-password`, { password: "BrandNewPassw0rd1" });
check("admin password reset signs the user out everywhere", (await v2.get("/api/auth/me")).status === 401);
r = await anon.post("/api/auth/login", { email: `secemp2${sfx}@webjal.test`, password: PW }); check("the old password stops working", r.status === 401);
r = await emp.post("/api/auth/change-password", { currentPassword: PW, newPassword: "short1" }); check("weak new passwords are refused", r.status === 400);
r = await admin.patch(`/api/users/1`, { name: "Admin", phone: null, role: "employee", is_active: true }); check("an admin can't demote themselves into a lockout", r.status === 400);

section("Audit coverage of sensitive actions");
r = await admin.get("/api/admin/audit?pageSize=100"); let acts = new Set(r.data.entries.map((e) => e.action)); for (const pg of [2, 3, 4, 5]) { const x = await admin.get(`/api/admin/audit?pageSize=100&page=${pg}`); x.data.entries.forEach((e) => acts.add(e.action)); }
for (const a of ["auth.login", "auth.login_failed", "auth.password_changed", "user.created", "user.password_reset", "user.updated", "lead.created", "document.uploaded", "document.downloaded", "settings.business_updated", "tax_invoice.issued", "tax_invoice.cancelled", "payment.recorded", "payment.voided", "expense.deleted", "backup.created", "report.exported"]) check(`audit log has ${a}`, acts.has(a));
r = await admin.get("/api/admin/audit?action=auth.login_failed&pageSize=5"); check("failed logins record IP and email", r.data.entries.length > 0 && !!r.data.entries[0].ip && JSON.stringify(r.data.entries[0].details).includes("@"));

if (process.env.PROD_URL) {
  section(`Production mode (${process.env.PROD_URL}): CSRF / Origin enforcement`);
  const P = process.env.PROD_URL, pc = new Client();
  r = await pc.post("/api/auth/login", { email: "admin@webjal.test", password: PW }, { base: P, headers: { Origin: P } }); check("login from the app's own origin works", r.status === 200, String(r.status));
  r = await pc.post("/api/leads", { name: "Cross-site" }, { base: P, headers: { Origin: "https://evil.example" } }); check("cross-origin POST is blocked (403)", r.status === 403, String(r.status));
  r = await pc.post("/api/leads", { name: "No origin" }, { base: P }); check("POST without an Origin header is blocked", r.status === 403, String(r.status));
  r = await pc.post("/api/leads", { name: "Same origin" }, { base: P, headers: { Origin: P } }); check("same-origin POST succeeds", r.status === 201, String(r.status));
  r = await pc.get("/api/leads", { base: P }); check("GET is unaffected", r.status === 200);
  r = await pc.get("/api/auth/me", { base: P }); check("production sets Strict-Transport-Security", !!r.headers.get("strict-transport-security"));
  check("production cookie is Secure", /Secure/i.test(pc.setCookie), pc.setCookie);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
