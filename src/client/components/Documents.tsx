import { useRef, useState } from "react";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import { del, fileSize, uploadFile } from "../lib/api";
import { useToast } from "../lib/app";
import { fmtDate } from "../lib/format";
import { ConfirmDialog, EmptyState, Spinner } from "./ui";

export default function Documents({ entityType, entityId, documents, canUpload, canDelete, onChange }: {
  entityType: "client" | "project" | "expense"; entityId: number; documents: any[]; canUpload: boolean; canDelete: (d: any) => boolean; onChange: () => void;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<any>(null);
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]; e.target.value = "";
    if (!files.length) return;
    setBusy(true);
    try { for (const f of files) await uploadFile(entityType, entityId, f); toast.ok(files.length > 1 ? `${files.length} files uploaded` : "File uploaded"); onChange(); }
    catch (x) { toast.err(x); onChange(); } finally { setBusy(false); }
  };
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between">
        <div><h2 className="text-sm font-bold">Documents</h2><p className="muted text-xs">PDF, images, Office files, CSV, TXT or ZIP — up to 10 MB each. Stored privately.</p></div>
        {canUpload && <><input ref={input} type="file" multiple className="hidden" onChange={onFile} aria-label="Choose files to upload" />
          <button className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />}Upload</button></>}
      </div>
      {documents.length === 0 ? <EmptyState icon={<FileText className="h-5 w-5" />} title="No documents yet" hint={canUpload ? "Upload contracts, briefs, assets or approvals." : undefined} /> : (
        <ul className="divide-y divide-surface-line dark:divide-night-line">
          {documents.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-center gap-3"><FileText className="h-5 w-5 shrink-0 text-brand-500" />
                <div className="min-w-0"><p className="truncate text-sm font-semibold">{d.file_name}</p><p className="muted text-xs">{fileSize(d.size_bytes)} · {fmtDate(d.created_at)}{d.uploaded_by_name ? ` · ${d.uploaded_by_name}` : ""}</p></div></div>
              <div className="flex shrink-0 gap-1">
                <a className="btn-ghost p-2" href={`/api/documents/${d.id}/download`} download={d.file_name} aria-label={`Download ${d.file_name}`}><Download className="h-4 w-4" /></a>
                {canDelete(d) && <button className="btn-ghost p-2 text-red-600 dark:text-red-400" onClick={() => setDeleting(d)} aria-label={`Delete ${d.file_name}`}><Trash2 className="h-4 w-4" /></button>}
              </div>
            </li>))}
        </ul>
      )}
      {deleting && <ConfirmDialog danger title="Delete this document?" confirmLabel="Delete document" message={<>“{deleting.file_name}” will be permanently removed from storage.</>} onClose={() => setDeleting(null)}
        onConfirm={async () => { try { await del(`/documents/${deleting.id}`); toast.ok("Document deleted"); setDeleting(null); onChange(); } catch (x) { toast.err(x); setDeleting(null); } }} />}
    </section>
  );
}
