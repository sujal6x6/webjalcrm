// End-to-end API test against a running `wrangler dev` (fresh local database).
// Usage: npm run dev:api (in another terminal), then: npm run test:api
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SETUP_KEY = process.env.SETUP_KEY ?? "test-setup-key-123";
let passed = 0, failed = 0;

class Client {
  cookie = "";
  async req(method, path, body) {
    const res = await fetch(BASE + path, {
      method, headers: { "Content-Type": "application/json", ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  }
  get = (p) => this.req("GET", p); post = (p, b = {}) => this.req("POST", p, b);
  put = (p, b) => this.req("PUT", p, b); patch = (p, b) => this.req("PATCH", p, b); del = (p) => this.req("DELETE", p);
}
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const section = (t) => console.log(`\n${t}`);

const admin = new Client(), emp = new Client(), anon = new Client();
const PW = "Str0ngPassw0rd!";

section("Setup & auth");
let r = await anon.get("/api/auth/setup-status");
check("fresh database needs setup", r.data?.needsSetup === true, JSON.stringify(r));
r = await anon.get("/api/leads");
check("API rejects unauthenticated requests", r.status === 401);
r = await anon.post("/api/auth/setup", { setupKey: "wrong", name: "Admin", email: "admin@webjal.test", password: PW });
check("setup rejects wrong key", r.status === 403);
r = await anon.post("/api/auth/setup", { setupKey: SETUP_KEY, name: "Admin", email: "admin@webjal.test", password: "short" });
check("setup rejects weak password", r.status === 400);
r = await admin.post("/api/auth/setup", { setupKey: SETUP_KEY, name: "Admin", email: "admin@webjal.test", password: PW });
check("setup creates Super Admin and signs in", r.status === 200 && admin.cookie.startsWith("wj_session="), JSON.stringify(r));
r = await anon.post("/api/auth/setup", { setupKey: SETUP_KEY, name: "Evil", email: "evil@x.test", password: PW });
check("setup cannot run twice", r.status === 409 || r.status === 403, String(r.status));
r = await admin.get("/api/auth/me");
check("me returns super_admin", r.data?.user?.role === "super_admin");

section("User management");
r = await admin.post("/api/users", { name: "Asha Employee", email: "asha@webjal.test", role: "employee", password: PW });
check("admin creates employee", r.status === 201, JSON.stringify(r));
const empId = r.data?.user?.id;
r = await admin.post("/api/users", { name: "Dup", email: "ASHA@webjal.test", role: "employee", password: PW });
check("duplicate email rejected (case-insensitive)", r.status === 409);
r = await emp.post("/api/auth/login", { email: "asha@webjal.test", password: "nope-nope-1" });
check("wrong password rejected", r.status === 401);
r = await emp.post("/api/auth/login", { email: "asha@webjal.test", password: PW });
check("employee logs in", r.status === 200);
r = await emp.get("/api/users");
check("employee blocked from user management", r.status === 403);
r = await admin.patch(`/api/users/1`, { name: "Admin", phone: null, role: "employee", is_active: true });
check("admin cannot demote self", r.status === 400);

section("Leads");
r = await admin.post("/api/leads", { name: "Ravi Kumar", business_name: "Kumar Sweets", email: "bad-email" });
check("invalid email rejected", r.status === 400);
r = await admin.post("/api/leads", { name: "Ravi Kumar", business_name: "Kumar Sweets", phone: "+91 98765 43210", email: "ravi@kumar.test",
  website: "kumarsweets.in", source: "Referral", service_id: 1, estimated_budget: 5000000, priority: "high", assigned_to: empId, next_followup_date: "2030-01-10" });
check("admin creates lead assigned to employee", r.status === 201 && r.data?.lead?.assigned_to === empId, JSON.stringify(r));
const lead1 = r.data?.lead?.id;
check("website normalised", r.data?.lead?.website === "https://kumarsweets.in");
r = await admin.post("/api/leads", { name: "Unassigned Lead", source: "Website" });
const lead2 = r.data?.lead?.id;
r = await emp.get("/api/leads");
check("employee only sees assigned leads", r.data?.total === 1 && r.data.leads[0].id === lead1, JSON.stringify(r.data?.total));
r = await emp.get(`/api/leads/${lead2}`);
check("employee blocked from unassigned lead", r.status === 403);
r = await emp.del(`/api/leads/${lead1}`);
check("employee cannot delete lead", r.status === 403);
r = await emp.put(`/api/leads/${lead1}`, { name: "Ravi Kumar", status: "contacted", priority: "high", assigned_to: null, next_followup_date: "2030-01-10" });
check("employee updates assigned lead status", r.status === 200 && r.data?.lead?.status === "contacted", JSON.stringify(r));
check("employee cannot reassign lead", r.data?.lead?.assigned_to === empId);
r = await emp.put(`/api/leads/${lead1}`, { name: "Ravi Kumar", status: "converted" });
check("cannot set converted via edit", r.status === 400);
r = await emp.post(`/api/leads/${lead1}/notes`, { note: "Called, wants a quote" });
check("add note", r.status === 201);
r = await admin.get("/api/leads?q=kumar&status=contacted&sort=name&dir=asc");
check("search + filter", r.data?.total === 1);
r = await admin.get("/api/leads?q=%25");
check("LIKE wildcards are escaped", r.data?.total === 0);
r = await admin.get("/api/leads?source=Website");
check("filter by source", r.data?.total === 1);
r = await admin.get(`/api/leads/${lead1}`);
check("lead profile has history + linked follow-up", r.data?.activities?.length >= 3 && r.data?.followups?.length === 1, JSON.stringify(r.data?.followups?.length));
const fu = r.data?.followups?.[0];
r = await admin.post(`/api/leads/${lead1}/followups`, { title: "Send proposal", due_date: "2020-01-01", due_time: "10:30", type: "email", priority: "high", assigned_to: empId });
check("schedule follow-up from lead profile", r.status === 201);
r = await emp.post(`/api/followups/${fu.id}/complete`, { outcome: "Spoke to Ravi" });
check("employee completes own follow-up", r.status === 200);
r = await emp.post(`/api/followups/${fu.id}/complete`, {});
check("completing twice is blocked", r.status === 409);

section("Dashboard");
r = await admin.get("/api/dashboard");
check("admin dashboard computes from DB", r.status === 200 && r.data.stats.total_leads === 2 && r.data.finance !== null, JSON.stringify(r.data?.stats));
check("overdue follow-up counted", r.data?.followups?.overdue === 1, JSON.stringify(r.data?.followups));
r = await emp.get("/api/dashboard");
check("employee dashboard is scoped and has no finance", r.data?.stats?.total_leads === 1 && r.data?.finance === null);

section("Conversion");
r = await emp.post(`/api/leads/${lead1}/convert`, {});
check("employee cannot convert", r.status === 403);
r = await admin.post(`/api/leads/${lead1}/convert`, { gstin: "bad" });
check("bad GSTIN rejected", r.status === 400);
r = await admin.post(`/api/leads/${lead1}/convert`, { client_type: "business", city: "Moradabad", state: "Uttar Pradesh", pin_code: "244001", gstin: "09AABCU9603R1ZM" });
check("admin converts lead → client", r.status === 201 && r.data?.client_id > 0, JSON.stringify(r));
const clientId = r.data?.client_id;
r = await admin.post(`/api/leads/${lead1}/convert`, {});
check("double conversion blocked", r.status === 409);
r = await admin.del(`/api/leads/${lead1}`);
check("converted lead cannot be deleted", r.status === 409);
r = await admin.get(`/api/leads/${lead1}`);
check("lead keeps history and links to client", r.data?.lead?.status === "converted" && r.data?.client?.id === clientId && r.data.activities.some((a) => a.type === "converted"));
r = await admin.get(`/api/clients/${clientId}`);
check("client profile includes lead origin + inherited follow-up history", r.data?.source_lead?.id === lead1 && r.data.followups.length >= 2 && r.data.activities.length >= 4, JSON.stringify([r.data?.followups?.length, r.data?.activities?.length]));
check("client GSTIN + state code stored", r.data?.client?.gstin === "09AABCU9603R1ZM" && r.data.client.state_code === "09");
r = await emp.get(`/api/clients/${clientId}`);
check("employee sees client from own lead, with limited fields", r.status === 200 && r.data.client.gstin === null && r.data.financials_visible === false);
r = await emp.put(`/api/clients/${clientId}`, { name: "x" });
check("employee cannot edit client", r.status === 403);

section("Clients");
r = await admin.post("/api/clients", { name: "Direct Client", email: "d@c.test", pin_code: "12" });
check("PIN validation", r.status === 400);
r = await admin.post("/api/clients", { name: "Direct Client", business_name: "DC Pvt Ltd", email: "d@c.test", state: "Delhi", pin_code: "110001" });
check("admin creates client directly", r.status === 201);
const c2 = r.data?.client?.id;
r = await emp.get(`/api/clients/${c2}`);
check("employee cannot see unrelated client", r.status === 404);
r = await emp.get("/api/clients");
check("employee client list is scoped", r.data?.total === 1);
r = await admin.post(`/api/clients/${c2}/archive`);
check("archive client", r.status === 200);
r = await admin.get("/api/clients");
check("archived clients hidden by default", r.data?.clients?.every((c) => c.id !== c2));
r = await admin.get("/api/clients?status=archived");
check("archived filter lists it", r.data?.clients?.some((c) => c.id === c2));
r = await admin.post(`/api/clients/${c2}/restore`);
check("restore client", r.status === 200);
r = await admin.get("/api/clients?q=DC%20Pvt");
check("client search", r.data?.total === 1);

section("Search, lookups, security");
r = await admin.get("/api/search?q=kumar");
check("global search finds lead and client", r.data?.leads?.length === 1 && r.data?.clients?.length === 1);
r = await emp.get("/api/lookups");
check("employee lookups limited to self", r.data?.employees?.length === 1 && r.data.services.length === 12);
r = await emp.post("/api/auth/change-password", { currentPassword: "wrong-pass-1", newPassword: "AnotherPassw0rd" });
check("change password needs correct current password", r.status === 400);
r = await emp.post("/api/auth/change-password", { currentPassword: PW, newPassword: "AnotherPassw0rd" });
check("change password", r.status === 200);
r = await emp.post("/api/auth/logout");
r = await emp.get("/api/leads");
check("logout invalidates session", r.status === 401);
r = await admin.patch(`/api/users/${empId}`, { name: "Asha Employee", phone: null, role: "employee", is_active: false });
check("admin deactivates employee", r.status === 200);
r = await emp.post("/api/auth/login", { email: "asha@webjal.test", password: "AnotherPassw0rd" });
check("deactivated user cannot log in", r.status === 401);
let limited = false;
for (let i = 0; i < 8; i++) { r = await anon.post("/api/auth/login", { email: "ratelimit@webjal.test", password: "whatever123" }); if (r.status === 429) limited = true; }
check("login is rate limited", limited);
r = await admin.get("/api/does-not-exist");
check("unknown API route returns JSON 404", r.status === 404 && r.data?.error);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
