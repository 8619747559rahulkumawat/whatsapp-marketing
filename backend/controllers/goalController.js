const Goal = require('../models/Goal');
const { pick } = require('../utils/response');

exports.getGoals = async (req, res) => {
  try {
    const filter = { tenantId: req.tenant._id };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.type) filter.type = req.query.type;
    if (req.user.role !== 'admin') filter.userId = req.user._id;
    const goals = await Goal.find(filter).populate('assignedTo', 'name email').sort({ createdAt: -1 });
    res.json({ success: true, goals });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getGoal = async (req, res) => {
  try {
    const goal = await Goal.findOne({ _id: req.params.id, tenantId: req.tenant._id }).populate('assignedTo', 'name email');
    if (!goal) return res.status(404).json({ success: false, message: 'Goal not found' });
    res.json({ success: true, goal });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createGoal = async (req, res) => {
  try {
    const goal = await Goal.create({ ...pick(req.body, ['name', 'description', 'type', 'target', 'deadline', 'status', 'assignedTo', 'progress', 'notes']), tenantId: req.tenant._id, userId: req.user._id });
    res.status(201).json({ success: true, goal });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateGoal = async (req, res) => {
  try {
    const goal = await Goal.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenant._id }, { ...pick(req.body, ['name', 'description', 'type', 'target', 'deadline', 'status', 'assignedTo', 'progress', 'notes']), updatedAt: new Date() }, { new: true }
    );
    if (!goal) return res.status(404).json({ success: false, message: 'Goal not found' });
    res.json({ success: true, goal });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteGoal = async (req, res) => {
  try {
    const goal = await Goal.findOneAndDelete({ _id: req.params.id, tenantId: req.tenant._id });
    if (!goal) return res.status(404).json({ success: false, message: 'Goal not found' });
    res.json({ success: true, message: 'Goal deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};
