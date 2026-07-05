const Contract = require('../models/Contract');
const Activity = require('../models/Activity');
const { pick } = require('../utils/response');

exports.getContracts = async (req, res) => {
  try {
    const filter = { tenantId: req.tenant._id };
    if (req.query.status) filter.status = req.query.status;
    if (req.user.role !== 'admin') filter.userId = req.user._id;
    const contracts = await Contract.find(filter).populate('contactId', 'name phone').sort({ createdAt: -1 });
    res.json({ success: true, contracts });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getContract = async (req, res) => {
  try {
    const contract = await Contract.findOne({ _id: req.params.id, tenantId: req.tenant._id }).populate('contactId', 'name phone');
    if (!contract) return res.status(404).json({ success: false, message: 'Contract not found' });
    res.json({ success: true, contract });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createContract = async (req, res) => {
  try {
    const contract = await Contract.create({
      ...pick(req.body, ['title', 'content', 'status', 'partyA', 'partyB', 'value', 'startDate', 'endDate', 'notes', 'contactId', 'dealId', 'template']), tenantId: req.tenant._id, userId: req.user._id
    });
    await Activity.create({
      tenantId: req.tenant._id, userId: req.user._id,
      contactId: req.body.contactId, dealId: req.body.dealId,
      type: 'system', title: `Contract created: ${contract.title}`,
      metadata: { contractId: contract._id }
    });
    res.status(201).json({ success: true, contract });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateContract = async (req, res) => {
  try {
    const contract = await Contract.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenant._id }, { ...pick(req.body, ['title', 'content', 'status', 'partyA', 'partyB', 'value', 'startDate', 'endDate', 'notes', 'contactId', 'dealId', 'template']), updatedAt: new Date() }, { new: true }
    );
    if (!contract) return res.status(404).json({ success: false, message: 'Contract not found' });
    res.json({ success: true, contract });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteContract = async (req, res) => {
  try {
    const contract = await Contract.findOneAndDelete({ _id: req.params.id, tenantId: req.tenant._id });
    if (!contract) return res.status(404).json({ success: false, message: 'Contract not found' });
    res.json({ success: true, message: 'Contract deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};
