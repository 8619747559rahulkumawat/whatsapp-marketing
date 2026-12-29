const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { compressImage } = require('../utils/imageCompressor');

// Extension is derived from the validated MIME type, never from the
// user-supplied filename, so a file cannot be saved as .html/.svg/.js.
const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/mpeg': '.mpeg',
  'video/quicktime': '.mov',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a'
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.resolve(__dirname, '..', process.env.UPLOAD_DIR || 'uploads');
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype] || '.bin';
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = {
    'image': ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
    'video': ['video/mp4', 'video/mpeg', 'video/quicktime'],
    'document': ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'text/csv'],
    'audio': ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4']
  };
  const allAllowed = Object.values(allowedTypes).flat();
  if (allAllowed.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`File type ${file.mimetype} not allowed`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE) || 52428800 }
});

// --- Magic-byte verification ---
// The declared MIME type comes from the client and can be spoofed, so the
// file's leading bytes must match the signature for its claimed type.
const fs = require('fs');

const SIGNATURES = [
  { mimes: ['image/jpeg'], test: (b) => b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF },
  { mimes: ['image/png'], test: (b) => b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 },
  { mimes: ['image/gif'], test: (b) => b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 },
  { mimes: ['image/webp'], test: (b) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { mimes: ['video/mp4', 'audio/mp4'], test: (b) => b.length >= 8 && b.toString('ascii', 4, 8) === 'ftyp' },
  { mimes: ['video/quicktime'], test: (b) => b.length >= 8 && ['ftyp', 'wide', 'mdat', 'free'].includes(b.toString('ascii', 4, 8)) },
  { mimes: ['video/mpeg'], test: (b) => b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xBA },
  { mimes: ['application/pdf'], test: (b) => b.length >= 4 && b.toString('ascii', 0, 4) === '%PDF' },
  { mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], test: (b) => b.length >= 2 && b[0] === 0x50 && b[1] === 0x4B },
  { mimes: ['application/msword'], test: (b) => b.length >= 4 && b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0 },
  { mimes: ['audio/mpeg'], test: (b) => b.length >= 3 && (b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) },
  { mimes: ['audio/wav'], test: (b) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE' },
  { mimes: ['audio/ogg'], test: (b) => b.length >= 4 && b.toString('ascii', 0, 4) === 'OggS' }
];

const TEXT_MIMES = ['text/plain', 'text/csv'];

const checkMagicBytes = (mimetype, buf) => {
  if (!buf || buf.length === 0) return false;
  if (TEXT_MIMES.includes(mimetype)) {
    return !buf.subarray(0, 8192).includes(0);
  }
  const sig = SIGNATURES.find((s) => s.mimes.includes(mimetype));
  if (!sig) return false;
  try { return sig.test(buf); } catch { return false; }
};

const fileMatchesMagic = (filePath, mimetype) => {
  const head = Buffer.alloc(4104);
  const fd = fs.openSync(filePath, 'r');
  try {
    const bytes = fs.readSync(fd, head, 0, 4104, 0);
    return checkMagicBytes(mimetype, head.subarray(0, bytes));
  } finally {
    fs.closeSync(fd);
  }
};

// Express middleware for routes using upload.single() directly.
const verifyMagicBytes = (req, res, next) => {
  if (!req.file) return next();
  let ok = false;
  try {
    ok = fileMatchesMagic(req.file.path, req.file.mimetype);
  } catch {
    ok = false;
  }
  if (!ok) {
    try { fs.unlinkSync(req.file.path); } catch { /* already gone */ }
    return res.status(400).json({ success: false, message: 'File content does not match its declared type' });
  }
  next();
};

const uploadWithCompression = (fieldName) => {
  return (req, res, next) => {
    upload.single(fieldName)(req, res, async (err) => {
      if (err) return next(err);
      if (req.file) {
        let ok = false;
        try {
          ok = fileMatchesMagic(req.file.path, req.file.mimetype);
        } catch {
          ok = false;
        }
        if (!ok) {
          try { fs.unlinkSync(req.file.path); } catch { /* already gone */ }
          return res.status(400).json({ success: false, message: 'File content does not match its declared type' });
        }
      }
      if (req.file && req.file.mimetype && req.file.mimetype.startsWith('image/')) {
        try {
          await compressImage(req.file.path, req.file.mimetype);
          const fs = require('fs');
          const stat = fs.statSync(req.file.path);
          req.file.size = stat.size;
        } catch (e) {
          console.error('Image compression error:', e.message);
        }
      }
      next();
    });
  };
};

module.exports = { upload, uploadWithCompression, verifyMagicBytes, checkMagicBytes };
