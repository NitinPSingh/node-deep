/**
 * MACHINE CODING: File Upload Service
 *
 * Features:
 * - Multipart form-data parsing (from scratch)
 * - File size limit enforcement
 * - MIME type validation
 * - Chunked upload (resumable)
 * - Stream processing (no full file in memory)
 * - Download with range support
 *
 * Run: node 10-file-upload-service.js
 * Test:
 *   curl -X POST http://localhost:4010/upload \
 *     -F "file=@/path/to/file.jpg" \
 *     -F "description=my photo"
 *
 *   curl http://localhost:4010/files
 *   curl http://localhost:4010/download/<fileId>
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');
const os = require('os');

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
const UPLOAD_DIR = path.join(os.tmpdir(), 'node-deep-uploads');
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'application/pdf', 'text/plain', 'text/csv',
  'application/json',
]);

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// In-memory file registry (replace with DB in production)
const fileRegistry = new Map(); // fileId → metadata

// ─────────────────────────────────────────────
// MULTIPART PARSER
// ─────────────────────────────────────────────
/**
 * Parse multipart/form-data from a request stream
 * Returns: { fields: {}, files: [{ fieldname, originalname, mimetype, size, path }] }
 *
 * In production: use multer, busboy, or formidable
 */
function parseMultipart(req, destDir, { maxSize = MAX_FILE_SIZE } = {}) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const boundaryMatch = contentType.match(/boundary=([^\s;]+)/);
    if (!boundaryMatch) return reject(new Error('No boundary found in Content-Type'));

    const boundary = `--${boundaryMatch[1]}`;
    const fields = {};
    const files = [];

    let buffer = Buffer.alloc(0);
    let totalSize = 0;
    let currentFile = null;
    let writeStream = null;

    req.on('error', reject);

    req.on('data', chunk => {
      totalSize += chunk.length;
      if (totalSize > maxSize) {
        req.destroy();
        return reject(Object.assign(new Error(`File exceeds ${maxSize} bytes`), { status: 413 }));
      }

      buffer = Buffer.concat([buffer, chunk]);

      // Process complete parts as they arrive
      while (true) {
        const boundaryBuf = Buffer.from(boundary);
        const idx = buffer.indexOf(boundaryBuf);
        if (idx === -1) break;

        const part = buffer.slice(0, idx);
        buffer = buffer.slice(idx + boundaryBuf.length);

        if (part.length < 4) continue; // skip preamble/epilogue

        // Parse headers from part
        const headerEnd = part.indexOf('\r\n\r\n');
        if (headerEnd === -1) continue;

        const headerStr = part.slice(2, headerEnd).toString(); // skip leading \r\n
        const bodyContent = part.slice(headerEnd + 4, -2); // skip trailing \r\n

        const dispositionMatch = headerStr.match(/Content-Disposition:.*?name="([^"]+)"(?:.*?filename="([^"]+)")?/i);
        if (!dispositionMatch) continue;

        const fieldname = dispositionMatch[1];
        const filename = dispositionMatch[2];
        const mimeMatch = headerStr.match(/Content-Type:\s*(.+)/i);
        const mimetype = mimeMatch ? mimeMatch[1].trim() : 'application/octet-stream';

        if (filename) {
          // It's a file
          const fileId = crypto.randomBytes(16).toString('hex');
          const ext = path.extname(filename);
          const destPath = path.join(destDir, `${fileId}${ext}`);

          fs.writeFileSync(destPath, bodyContent); // for streaming: use pipe to writeStream

          files.push({
            fieldname, originalname: filename, mimetype,
            size: bodyContent.length,
            path: destPath, id: fileId,
          });
        } else {
          // It's a field
          fields[fieldname] = bodyContent.toString();
        }
      }
    });

    req.on('end', () => resolve({ fields, files }));
  });
}

// ─────────────────────────────────────────────
// STREAM-BASED UPLOAD (for large files)
// ─────────────────────────────────────────────
function uploadStream(req, destPath, maxSize = MAX_FILE_SIZE) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const writeStream = fs.createWriteStream(destPath);
    const hash = crypto.createHash('sha256'); // generate checksum

    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxSize) {
        writeStream.destroy();
        fs.unlinkSync(destPath);
        return reject(Object.assign(new Error('File too large'), { status: 413 }));
      }
      hash.update(chunk);
      if (!writeStream.write(chunk)) {
        req.pause(); // backpressure
      }
    });

    writeStream.on('drain', () => req.resume());

    req.on('end', () => {
      writeStream.end();
      resolve({ size, checksum: hash.digest('hex') });
    });

    req.on('error', err => { writeStream.destroy(); fs.unlinkSync(destPath); reject(err); });
    writeStream.on('error', reject);
  });
}

// ─────────────────────────────────────────────
// CHUNKED UPLOAD STATE
// ─────────────────────────────────────────────
const chunkedUploads = new Map(); // uploadId → { filename, mimetype, totalSize, chunks: Set }

// ─────────────────────────────────────────────
// HTTP SERVER
// ─────────────────────────────────────────────
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const { pathname, query } = url.parse(req.url, true);

  try {
    // ── POST /upload (multipart) ─────────────
    if (req.method === 'POST' && pathname === '/upload') {
      const { fields, files } = await parseMultipart(req, UPLOAD_DIR);

      const savedFiles = [];
      for (const file of files) {
        // Validate MIME type
        if (!ALLOWED_MIMES.has(file.mimetype)) {
          fs.unlinkSync(file.path);
          return json(res, 415, { error: `MIME type ${file.mimetype} not allowed` });
        }

        const metadata = {
          id: file.id,
          originalname: file.originalname,
          mimetype: file.mimetype,
          size: file.size,
          path: file.path,
          uploadedAt: new Date().toISOString(),
          description: fields.description || '',
        };
        fileRegistry.set(file.id, metadata);
        savedFiles.push({ id: file.id, name: file.originalname, size: file.size, mimetype: file.mimetype });
        console.log(`[Upload] saved: ${file.originalname} (${file.size} bytes) → ${file.id}`);
      }

      return json(res, 201, { uploaded: savedFiles, fields });
    }

    // ── POST /upload/chunked/init ────────────
    if (req.method === 'POST' && pathname === '/upload/chunked/init') {
      let body = '';
      req.on('data', c => body += c);
      await new Promise(r => req.on('end', r));
      const { filename, mimetype, totalSize } = JSON.parse(body);

      if (!ALLOWED_MIMES.has(mimetype)) return json(res, 415, { error: 'MIME type not allowed' });

      const uploadId = crypto.randomBytes(16).toString('hex');
      chunkedUploads.set(uploadId, { filename, mimetype, totalSize, chunks: new Set(), uploadedBytes: 0 });
      return json(res, 201, { uploadId, message: 'Chunked upload initialized' });
    }

    // ── POST /upload/chunked/:uploadId/chunk/:chunkIndex ─
    if (req.method === 'POST' && pathname.startsWith('/upload/chunked/')) {
      const parts = pathname.split('/');
      const uploadId = parts[3];
      const chunkIndex = parseInt(parts[5]);

      const upload = chunkedUploads.get(uploadId);
      if (!upload) return json(res, 404, { error: 'Upload session not found' });

      const chunkPath = path.join(UPLOAD_DIR, `${uploadId}.chunk.${chunkIndex}`);
      const { size } = await uploadStream(req, chunkPath, MAX_FILE_SIZE);
      upload.chunks.add(chunkIndex);
      upload.uploadedBytes += size;

      const progress = Math.round((upload.uploadedBytes / upload.totalSize) * 100);
      console.log(`[Chunked] ${uploadId} chunk ${chunkIndex} received (${progress}% complete)`);

      return json(res, 200, { chunkIndex, uploadedBytes: upload.uploadedBytes, progress });
    }

    // ── POST /upload/chunked/:uploadId/complete ─
    if (req.method === 'POST' && pathname.match(/\/upload\/chunked\/[^/]+\/complete/)) {
      const uploadId = pathname.split('/')[3];
      const upload = chunkedUploads.get(uploadId);
      if (!upload) return json(res, 404, { error: 'Upload session not found' });

      // Assemble chunks in order
      const sortedChunks = [...upload.chunks].sort((a, b) => a - b);
      const fileId = crypto.randomBytes(16).toString('hex');
      const ext = path.extname(upload.filename);
      const finalPath = path.join(UPLOAD_DIR, `${fileId}${ext}`);

      const writeStream = fs.createWriteStream(finalPath);
      for (const chunkIndex of sortedChunks) {
        const chunkPath = path.join(UPLOAD_DIR, `${uploadId}.chunk.${chunkIndex}`);
        const data = fs.readFileSync(chunkPath);
        writeStream.write(data);
        fs.unlinkSync(chunkPath); // clean up chunk
      }
      await new Promise(r => writeStream.end(r));
      chunkedUploads.delete(uploadId);

      const metadata = { id: fileId, originalname: upload.filename, mimetype: upload.mimetype, size: upload.uploadedBytes, path: finalPath, uploadedAt: new Date().toISOString() };
      fileRegistry.set(fileId, metadata);
      console.log(`[Chunked] assembled ${upload.filename} → ${fileId}`);
      return json(res, 200, { fileId, message: 'Upload complete' });
    }

    // ── GET /files ───────────────────────────
    if (req.method === 'GET' && pathname === '/files') {
      const files = [...fileRegistry.values()].map(({ id, originalname, mimetype, size, uploadedAt }) =>
        ({ id, name: originalname, mimetype, size, uploadedAt, downloadUrl: `/download/${id}` })
      );
      return json(res, 200, { files, count: files.length });
    }

    // ── GET /download/:id ────────────────────
    if (req.method === 'GET' && pathname.startsWith('/download/')) {
      const fileId = pathname.slice('/download/'.length);
      const metadata = fileRegistry.get(fileId);
      if (!metadata || !fs.existsSync(metadata.path)) return json(res, 404, { error: 'File not found' });

      const stat = fs.statSync(metadata.path);
      const rangeHeader = req.headers.range;

      if (rangeHeader) {
        // RANGE request (partial content — for video streaming, resumable downloads)
        const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
        const start = parseInt(startStr);
        const end = endStr ? parseInt(endStr) : stat.size - 1;
        const chunkSize = end - start + 1;

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': metadata.mimetype,
        });
        fs.createReadStream(metadata.path, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Type': metadata.mimetype,
          'Content-Length': stat.size,
          'Content-Disposition': `attachment; filename="${metadata.originalname}"`,
          'Accept-Ranges': 'bytes',
        });
        fs.createReadStream(metadata.path).pipe(res); // stream — doesn't load into memory
      }
      return;
    }

    // ── DELETE /files/:id ────────────────────
    if (req.method === 'DELETE' && pathname.startsWith('/files/')) {
      const fileId = pathname.slice('/files/'.length);
      const metadata = fileRegistry.get(fileId);
      if (!metadata) return json(res, 404, { error: 'File not found' });
      if (fs.existsSync(metadata.path)) fs.unlinkSync(metadata.path);
      fileRegistry.delete(fileId);
      return json(res, 200, { deleted: fileId });
    }

    json(res, 404, { error: 'Not found' });

  } catch (err) {
    console.error('[Server error]', err.message);
    json(res, err.status || 500, { error: err.message });
  }
});

server.listen(4010, () => {
  console.log(`File Upload Service on http://localhost:4010`);
  console.log(`Upload dir: ${UPLOAD_DIR}\n`);
  console.log('Test:');
  console.log("  echo 'hello world' > /tmp/test.txt");
  console.log("  curl -X POST http://localhost:4010/upload -F 'file=@/tmp/test.txt' -F 'description=test file'");
  console.log("  curl http://localhost:4010/files");
});

/**
 * DESIGN DISCUSSION:
 *
 * Q: How to handle very large files?
 * A: Chunked upload — client splits file into chunks (5MB each),
 *    uploads each chunk independently, server assembles at the end.
 *    This allows: pause/resume, parallel chunk upload, progress tracking.
 *
 * Q: Where to store files in production?
 * A: Object storage: S3, GCS, Azure Blob.
 *    Generate pre-signed URLs so client uploads directly to S3 (bypasses your server).
 *    Server only stores metadata in DB.
 *
 * Q: Security considerations?
 * A: Validate MIME type (check magic bytes, not just Content-Type header)
 *    Scan for malware (ClamAV integration)
 *    Store files outside web root (prevent direct URL access)
 *    Generate non-guessable file IDs
 *    Set Content-Security-Policy on served files
 */
