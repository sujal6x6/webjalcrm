import { Hono } from "hono";
import { z } from "zod";
import type { AppContext } from "../types";
import { audit, fail, optStr, parseBody, reqStr } from "../lib/util";
import { requireAdmin } from "../middleware";

const services = new Hono<AppContext>();

const schema = z.object({
  name: reqStr(100),
  description: optStr(500),
  default_price: z.number().int().min(0).max(100_000_000_000), // paise
  billing_type: z.enum(["one_time", "monthly", "quarterly", "yearly"]),
  tax_rate: z.number().min(0).max(100),
  sac_code: z.string().nullish().transform((v) => v?.trim() || null).refine((v) => v === null || /^\d{4,8}$/.test(v), "SAC code must be 4 to 8 digits"),
  is_active: z.boolean().default(true),
});

const USAGE = `(SELECT COUNT(*) FROM leads l WHERE l.service_id = s.id) + (SELECT COUNT(*) FROM projects p WHERE p.service_id = s.id)
               + (SELECT COUNT(*) FROM tax_invoice_items i WHERE i.service_id = s.id) + (SELECT COUNT(*) FROM proforma_invoice_items i WHERE i.service_id = s.id)`;

services.get("/", async (c) => {
  const admin = c.get("user").role === "super_admin";
  const { results } = await c.env.DB.prepare(
    `SELECT s.*, ${USAGE} AS usage_count FROM services s ${admin ? "" : "WHERE s.is_active = 1"} ORDER BY s.is_active DESC, s.name COLLATE NOCASE`,
  ).all();
  return c.json({ services: results });
});

services.post("/", requireAdmin, async (c) => {
  const b = await parseBody(c, schema);
  if (await c.env.DB.prepare("SELECT 1 FROM services WHERE name = ?").bind(b.name).first()) return fail(409, "A service with this name already exists");
  const r = await c.env.DB.prepare(
    "INSERT INTO services (name, description, default_price, billing_type, tax_rate, sac_code, is_active) VALUES (?,?,?,?,?,?,?)",
  ).bind(b.name, b.description, b.default_price, b.billing_type, b.tax_rate, b.sac_code, b.is_active ? 1 : 0).run();
  const id = r.meta.last_row_id as number;
  await audit(c, "service.created", "service", id, { name: b.name });
  return c.json({ service: await c.env.DB.prepare("SELECT * FROM services WHERE id = ?").bind(id).first() }, 201);
});

services.put("/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const b = await parseBody(c, schema);
  if (!(await c.env.DB.prepare("SELECT 1 FROM services WHERE id = ?").bind(id).first())) return fail(404, "Service not found");
  if (await c.env.DB.prepare("SELECT 1 FROM services WHERE name = ? AND id <> ?").bind(b.name, id).first()) return fail(409, "A service with this name already exists");
  await c.env.DB.prepare(
    "UPDATE services SET name=?, description=?, default_price=?, billing_type=?, tax_rate=?, sac_code=?, is_active=?, updated_at=? WHERE id=?",
  ).bind(b.name, b.description, b.default_price, b.billing_type, b.tax_rate, b.sac_code, b.is_active ? 1 : 0, new Date().toISOString(), id).run();
  await audit(c, "service.updated", "service", id, { name: b.name, price: b.default_price, tax_rate: b.tax_rate, active: b.is_active });
  return c.json({ service: await c.env.DB.prepare("SELECT * FROM services WHERE id = ?").bind(id).first() });
});

export default services;
