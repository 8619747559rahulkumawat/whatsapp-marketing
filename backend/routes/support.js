const express = require('express');
const router = express.Router();
const supportController = require('../controllers/supportController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const { requireTeamManager } = require('../middleware/rbac');

router.use(auth, tenantMiddleware);

const setScopeMy = (req, res, next) => { req.query.scope = 'my'; next(); };
router.get('/my', setScopeMy, supportController.getTickets);
router.get('/all', supportController.getTickets);
router.post('/', supportController.createTicket);
router.put('/:id/status', supportController.updateTicketStatus);
router.put('/:id/assign', requireTeamManager, supportController.assignTicket);
router.post('/:id/notes', supportController.addTicketNote);
router.get('/agent-performance', supportController.getAgentPerformance);
router.get('/analytics', supportController.getInboxAnalytics);

module.exports = router;
