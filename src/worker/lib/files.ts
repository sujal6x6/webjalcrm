const CHUNK_BYTES = 512 * 1024;

type FileRow = {
  key: string;
  size: number;
  content_type: string | null;
  metadata: string;
  created_at: string;
};

type FileOptions = {
  httpMetadata?: { contentType: string };
  customMetadata?: Record<string, string>;
};

function describe(row: FileRow) {
  return {
    key: row.key,
    size: row.size,
    uploaded: new Date(row.created_at),
    httpMetadata: row.content_type ? { contentType: row.content_type } : undefined,
    customMetadata: JSON.parse(row.metadata) as Record<string, string>,
  };
}

export function files(db: D1Database) {
  return {
    async put(key: string, value: ArrayBuffer | ArrayBufferView | ReadableStream, options: FileOptions = {}) {
      const bytes = value instanceof ReadableStream
        ? new Uint8Array(await new Response(value).arrayBuffer())
        : value instanceof ArrayBuffer
          ? new Uint8Array(value)
          : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      const statements = [
        db.prepare("DELETE FROM stored_files WHERE key = ?").bind(key),
        db.prepare("INSERT INTO stored_files (key, size, content_type, metadata, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(key, bytes.byteLength, options.httpMetadata?.contentType ?? null, JSON.stringify(options.customMetadata ?? {}), new Date().toISOString()),
      ];
      const insert = db.prepare("INSERT INTO stored_file_chunks (key, position, bytes) VALUES (?, ?, ?)");
      for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
        statements.push(insert.bind(key, offset / CHUNK_BYTES, bytes.slice(offset, offset + CHUNK_BYTES).buffer));
      }
      await db.batch(statements);
    },

    async get(key: string) {
      const [file, chunks] = await db.batch<FileRow & { bytes: number[] }>([
        db.prepare("SELECT * FROM stored_files WHERE key = ?").bind(key),
        db.prepare("SELECT bytes FROM stored_file_chunks WHERE key = ? ORDER BY position").bind(key),
      ]);
      const row = file.results[0];
      if (!row) return null;
      const body = new Blob(chunks.results.map((chunk) => Uint8Array.from(chunk.bytes)));
      return { ...describe(row), body: body.stream(), arrayBuffer: () => body.arrayBuffer() };
    },

    async delete(key: string) {
      await db.prepare("DELETE FROM stored_files WHERE key = ?").bind(key).run();
    },

    async list(prefix: string) {
      const { results } = await db.prepare("SELECT * FROM stored_files WHERE key LIKE ? ORDER BY created_at DESC")
        .bind(`${prefix}%`).all<FileRow>();
      return results.map(describe);
    },
  };
}
