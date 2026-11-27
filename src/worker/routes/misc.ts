import { Hono } from "hono";
import type { AppContext } from "../types";
import { likeTerm } from "../lib/util";

export const LEAD_SOURCES = ["Website", "Referral", "Google Search", "Social Media", "Cold Call", "WhatsApp", "Walk-in", "Other"];

const misc = new Hono<AppContext>();

misc.get("/lookups", async (c) => {
  const me = c.get("user");
  const db = c.env.DB;
  const [services, employees, sources, cats] = await db.batch([
    db.prepare("SELECT id, name, default_price, tax_rate, sac_code, billing_type FROM services WHERE is_active = 1 ORDER BY name"),
    me.role === "super_admin"
      ? db.prepare("SELECT id, name, role_id FROM users WHERE is_active = 1 ORDER BY name")
      : db.prepare("SELECT id, name, role_id FROM users WHERE id = ?").bind(me.id),
    db.prepare("SELECT DISTINCT source FROM leads WHERE source IS NOT NULL ORDER BY source"),
    db.prepare("SELECT DISTINCT business_category c FROM (SELECT business_category FROM leads UNION SELECT business_category FROM clients) WHERE business_category IS NOT NULL ORDER BY 1"),
  ]);
  const used = (sources.results as { source: string }[]).map((s) => s.source);
  return c.json({
    services: services.results, employees: employees.results,
    sources: [...new Set([...LEAD_SOURCES, ...used])],
    categories: (cats.results as { c: string }[]).map((x) => x.c),
  });
});

misc.get("/search", async (c) => {
  const q = c.req.query("q")?.trim();
  if (!q || q.length < 2) return c.json({ leads: [], clients: [] });
  const me = c.get("user");
  const t = likeTerm(q);
  const db = c.env.DB;
  const like = (cols: string[]) => cols.map((x) => `${x} LIKE ?1 ESCAPE '\\'`).join(" OR ");
  const [leads, clients] = await db.batch([
    db.prepare(`SELECT id, name, business_name, status FROM leads l WHERE (${like(["name", "business_name", "phone", "email"])})
                ${me.role === "employee" ? `AND assigned_to = ${me.id}` : ""} ORDER BY created_at DESC LIMIT 6`).bind(t),
    db.prepare(`SELECT c.id, c.name, c.business_name, c.status FROM clients c WHERE (${like(["c.name", "c.business_name", "c.phone", "c.email", "c.contact_person"])})
                ${me.role === "employee" ? `AND (EXISTS (SELECT 1 FROM projects p WHERE p.client_id=c.id AND p.assigned_to=${me.id}) OR EXISTS (SELECT 1 FROM leads l WHERE l.id=c.source_lead_id AND l.assigned_to=${me.id}))` : ""}
                ORDER BY c.created_at DESC LIMIT 6`).bind(t),
  ]);
  return c.json({ leads: leads.results, clients: clients.results });
});

export default misc;
