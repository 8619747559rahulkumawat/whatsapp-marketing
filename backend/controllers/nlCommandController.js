// Natural-language command endpoints (Phase 5).
// POST /api/ai/command  — execute a NL command; writes require confirm:true.
const { executeCommand } = require('../services/nlCommandService');

exports.runCommand = async (req, res) => {
  try {
    const { command, confirm, body } = req.body;
    if (!command || typeof command !== 'string') {
      return res.status(400).json({ success: false, message: 'A "command" string is required' });
    }
    const result = await executeCommand(command, req.tenant._id, { confirm: !!confirm, body });
    if (result.success) {
      return res.status(200).json({
        success: true,
        intent: result.intent,
        confirmRequired: result.confirmRequired || false,
        answer: result.answer,
        data: result.data || null
      });
    }
    return res.status(400).json({ success: false, message: result.error || 'Command failed', intent: result.intent });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.listCommands = async (req, res) => {
  const { COMMANDS } = require('../services/nlCommandService');
  res.json({ success: true, commands: COMMANDS.map((c) => ({ name: c.name, read: c.read, description: c.match.source.slice(0, 60) })) });
};
