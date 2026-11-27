import { useRef } from "react";
import { Download, ExternalLink, Printer } from "lucide-react";
import { Modal } from "./ui";

/** Previews a PDF served by the API in a same-origin frame, with Print and Download. */
export function PdfPreviewModal({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const print = () => { try { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); } catch { window.open(url, "_blank", "noopener"); } };
  return (
    <Modal wide title={title} onClose={onClose} footer={<>
      <a className="btn-secondary" href={url} target="_blank" rel="noreferrer noopener"><ExternalLink className="h-4 w-4" />Open in new tab</a>
      <a className="btn-secondary" href={`${url}${url.includes("?") ? "&" : "?"}download=1`}><Download className="h-4 w-4" />Download PDF</a>
      <button className="btn-primary" onClick={print}><Printer className="h-4 w-4" />Print</button>
    </>}>
      <iframe ref={frame} src={url} title={title} className="h-[68vh] w-full rounded-lg border border-surface-line bg-white dark:border-night-line" />
    </Modal>
  );
}

export const whatsappLink = (phone: string | null | undefined, text: string) =>
  `https://wa.me/${(phone ?? "").replace(/[^\d]/g, "").replace(/^0+/, "").replace(/^(\d{10})$/, "91$1")}?text=${encodeURIComponent(text)}`;
