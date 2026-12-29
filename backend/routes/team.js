const express = require('express');
const router = express.Router();
const teamController = require('../controllers/teamController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const { requireTeamManager } = require('../middleware/rbac');
router.use(auth);
router.use(tenantMiddleware);

router.get('/', teamController.getTeamMembers);
// Mutations require manage_team (owner/admin/team-admin) — prevents privilege escalation by any tenant user.
router.post('/', requireTeamManager, teamController.addTeamMember);
router.put('/:id', requireTeamManager, teamController.updateTeamMember);
router.delete('/:id', requireTeamManager, teamController.removeTeamMember);
router.post('/assign-chat', teamController.assignChat);
router.post('/internal-note', teamController.addInternalNote);
router.get('/shared-inbox', teamController.getSharedInbox);

module.exports = router;
