const express = require('express');
const router = express.Router();
const contactController = require('../controllers/contactController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
// Apply auth and tenant middleware to all routes
router.use(auth);
router.use(tenantMiddleware);

const multer = require('multer');
// Contact import (CSV/XLSX) is parsed from memory. The shared disk
// upload middleware cannot be used here — and previously this route had
// no upload middleware at all, so req.file was always undefined and
// every import failed with "CSV file required".
const uploadImport = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(file.mimetype)
      || /\.(csv|xlsx|xls)$/i.test(file.originalname || '');
    cb(ok ? null : new Error('Only CSV or Excel (.xlsx) files are allowed'), ok);
  }
});
const handleImportUpload = (req, res, next) => {
  uploadImport.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    // Content check: real XLSX is a ZIP, real XLS is OLE, CSV is text (no NUL bytes).
    // Declared MIME/extension alone can be spoofed.
    if (req.file && req.file.buffer) {
      const buf = req.file.buffer;
      const isZip = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4B;
      const isOle = buf.length >= 4 && buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0;
      const isText = !buf.subarray(0, 8192).includes(0);
      if (!isZip && !isOle && !isText) {
        return res.status(400).json({ success: false, message: 'File content is not a valid CSV or Excel file' });
      }
    }
    next();
  });
};

router.get('/', contactController.getContacts);
router.post('/', contactController.createContact);
router.get('/tags/stats', contactController.getTagStats);
router.get('/variables', contactController.getContactVariables);
router.get('/export', contactController.exportContacts);
router.get('/export/:format', contactController.exportContacts);
router.post('/import', handleImportUpload, contactController.importContacts);
router.post('/bulk-delete', contactController.bulkDelete);
router.get('/groups', contactController.getGroups);
router.post('/groups', contactController.createGroup);

// Group scraping routes
router.get('/groups/scrapes', contactController.getGroupScrapes);
router.post('/groups/scrape', contactController.startGroupScrape);
router.post('/groups/scrape-all', contactController.scrapeAllGroups);
router.get('/groups/scrape/:id/members', contactController.getGroupScrapeMembers);
router.get('/groups/scrape/:id/export', contactController.exportGroupScrape);
router.get('/groups/scrape/:id/export/:format', contactController.exportGroupScrape);
router.post('/groups/scrape/:id/import', contactController.importGroupScrape);
router.delete('/groups/scrape/:id', contactController.deleteGroupScrape);
router.post('/groups/scrape-messages', contactController.scrapeGroupMessages);
router.get('/groups/scrape/:id/messages', contactController.getScrapedMessages);
router.get('/groups/scrape/:id/export-messages', contactController.exportGroupMessages);
router.post('/groups/:id/contacts', contactController.addContactsToGroup);
router.put('/groups/:id', contactController.updateGroup);
router.delete('/groups/:id', contactController.deleteGroup);

router.get('/:id', contactController.getContact);
router.put('/:id', contactController.updateContact);
router.delete('/:id', contactController.deleteContact);

module.exports = router;
