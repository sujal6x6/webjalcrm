import { files } from "../lib/files";
import { Hono, type Context } from "hono";
import type { AppContext } from "../types";
import { activityStmt, auditStmt, clean, fail } from "../lib/util";
import { loadProject } from "./projects";

// Private storage: files live in D1 and are only reachable through these authenticated endpoints.
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv", txt: "text/plain", zip: "application/zip",
};

const documents = new Hono<AppContext>();

/** Throws unless the signed-in user may touch files attached to this record. */
async function assertAccess(c: Context<AppContext>, type: string, id: number) {
  if (type === "project") { await loadProject(c, id); return; }
  if (type === "client") {
    if (c.get("user").role !== "super_admin") fail(403, "Only a Super Admin can manage client documents");
    if (!(await c.env.DB.prepare("SELECT 1 FROM clients WHERE id = ?").bind(id).first())) fail(404, "Client not found");
    return;
  }
  if (type === "expense") {
    if (c.get("user").role !== "super_admin") fail(403, "Only a Super Admin can manage expense receipts");
    if (!(await c.env.DB.prepare("SELECT 1 FROM expenses WHERE id = ?").bind(id).first())) fail(404, "Expense not found");
    return;
  }
  fail(400, "Files can be attached to clients, projects and expenses");
}

const safeName = (n: string) => (clean(n.replace(/[\\/\u0000-\u001f"<>|:*?]/g, "_")) ?? "file").slice(-120);

documents.post("/", async (c) => {
  const me = c.get("user");
  if (Number(c.req.header("content-length") ?? 0) > MAX_BYTES + 100_000) return fail(400, "File is too large. The limit is 10 MB.");
  let form: FormData;
  try { form = await c.req.formData(); } catch { return fail(400, "Upload the file as multipart form data"); }
  const type = String(form.get("entity_type") ?? ""), id = Number(form.get("entity_id"));
  const file = form.get("file");
  if (!id || !(file instanceof File)) return fail(400, "Choose a file to upload");
  await assertAccess(c, type, id);
  if (file.size === 0) return fail(400, "That file is empty");
  if (file.size > MAX_BYTES) return fail(400, "File is too large. The limit is 10 MB.");
  const name = safeName(file.name);
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const contentType = TYPES[ext];
  if (!contentType) return fail(400, `.${ext || "?"} files aren't allowed. Use PDF, images, Office files, CSV, TXT or ZIP.`);
  const key = `${type}/${id}/${crypto.randomUUID()}.${ext}`;
  await files(c.env.DB).put(key, file.stream(), { httpMetadata: { contentType }, customMetadata: { originalName: name, uploadedBy: String(me.id) } });
  try {
    const r = await c.env.DB.prepare("INSERT INTO documents (entity_type, entity_id, file_name, r2_key, content_type, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?,?)")
      .bind(type, id, name, key, contentType, file.size, me.id).run();
    const docId = r.meta.last_row_id as number;
    await c.env.DB.batch([
      activityStmt(c.env.DB, type, id, "document_uploaded", `Document uploaded: ${name}`, null, me.id),
      auditStmt(c, "document.uploaded", type, id, { document_id: docId, name, size: file.size }),
    ]);
    return c.json({ document: { id: docId, file_name: name, content_type: contentType, size_bytes: file.size } }, 201);
  } catch (e) {
    await files(c.env.DB).delete(key); // don't leave orphaned files behind
    throw e;
  }
});

async function loadDoc(c: Context<AppContext>, id: number) {
  const d = await c.env.DB.prepare("SELECT * FROM documents WHERE id = ?").bind(id).first<any>();
  if (!d) return fail(404, "Document not found");
  await assertAccess(c, d.entity_type, d.entity_id);
  return d;
}

documents.get("/:id/download", async (c) => {
  const d = await loadDoc(c, Number(c.req.param("id")));
  const obj = await files(c.env.DB).get(d.r2_key);
  if (!obj) return fail(404, "The stored file is missing");
  await auditStmt(c, "document.downloaded", d.entity_type, d.entity_id, { document_id: d.id }).run();
  return new Response(obj.body, {
    headers: {
      "Content-Type": d.content_type ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(d.file_name)}`,
      "Content-Length": String(obj.size),
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "private, no-store",
    },
  });
});

documents.delete("/:id", async (c) => {
  const me = c.get("user");
  const d = await loadDoc(c, Number(c.req.param("id")));
  if (me.role !== "super_admin" && d.uploaded_by !== me.id) return fail(403, "You can only delete files you uploaded");
  await files(c.env.DB).delete(d.r2_key);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM documents WHERE id = ?").bind(d.id),
    activityStmt(c.env.DB, d.entity_type, d.entity_id, "document_deleted", `Document deleted: ${d.file_name}`, null, me.id),
    auditStmt(c, "document.deleted", d.entity_type, d.entity_id, { document_id: d.id, name: d.file_name }),
  ]);
  return c.json({ ok: true });
});

export default documents;
