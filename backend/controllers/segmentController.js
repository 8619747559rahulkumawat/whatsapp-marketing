// Saved contact segments: named filter bundles reused for campaign targeting,
// bulk sends and exports. Filters are type-validated and resolved against
// real Contact records.
const mongoose = require('mongoose');
const Contact = require('../models/Contact');
const ContactSegment = require('../models/ContactSegment');

const VALID_STATUSES = new Set(['active', 'opted_out']);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Build a Mongo filter from a validated segment filter bundle.
const buildSegmentFilter = (filters = {}) => {
  const filter = {};
  if (typeof filters.groupId === 'string' && filters.groupId && mongoose.Types.ObjectId.isValid(filters.groupId)) {
    filter.groups = filters.groupId;
  }
  if (typeof filters.search === 'string' && filters.search.trim()) {
    const rx = new RegExp(escapeRegex(filters.search.trim()), 'i');
    filter.$or = [{ name: rx }, { phone: rx }];
  }
  if (typeof filters.tag === 'string' && filters.tag.trim()) filter.tags = filters.tag.trim();
  if (filters.status === 'opted_out') filter.isBlacklisted = true;
  else if (filters.status === 'active') filter.$or = [{ isBlacklisted: false }, { isBlacklisted: { $exists: false } }];
  if (typeof filters.source === 'string' && filters.source.trim()) filter.source = filters.source.trim();
  if (typeof filters.country === 'string' && /^\d{1,3}$/.test(filters.country.trim())) {
    filter.phone = new RegExp(`^\\+?${filters.country.trim()}\\d`);
  }
  const fromDate = filters.from ? new Date(filters.from) : null;
  const toDate = filters.to ? new Date(filters.to) : null;
  if ((fromDate && !isNaN(fromDate)) || (toDate && !isNaN(toDate))) {
    filter.createdAt = {};
    if (fromDate && !isNaN(fromDate)) filter.createdAt.$gte = fromDate;
    if (toDate && !isNaN(toDate)) filter.createdAt.$lte = toDate;
  }
  return filter;
};

// Validate + normalize an incoming filter bundle. Returns {filters, error}.
const validateFilters = (raw) => {
  const filters = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  if (src.groupId !== undefined) {
    if (typeof src.groupId !== 'string' || !mongoose.Types.ObjectId.isValid(src.groupId)) {
      return { error: 'Invalid groupId' };
    }
    filters.groupId = src.groupId;
  }
  for (const key of ['search', 'tag', 'source']) {
    if (src[key] !== undefined) {
      if (typeof src[key] !== 'string') return { error: `${key} must be a string` };
      filters[key] = src[key];
    }
  }
  if (src.status !== undefined) {
    if (!VALID_STATUSES.has(src.status)) return { error: 'status must be active or opted_out' };
    filters.status = src.status;
  }
  if (src.country !== undefined) {
    if (typeof src.country !== 'string' || !/^\d{1,3}$/.test(src.country.trim())) return { error: 'country must be 1-3 digits' };
    filters.country = src.country.trim();
  }
  for (const key of ['from', 'to']) {
    if (src[key] !== undefined) {
      if (typeof src[key] !== 'string' || isNaN(new Date(src[key]))) return { error: `${key} must be a valid date` };
      filters[key] = src[key];
    }
  }
  return { filters };
};

exports.getSegments = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const segments = await ContactSegment.find(isAdmin ? { tenantId: req.tenant._id } : { userId: req.user._id })
      .sort({ updatedAt: -1 });
    res.json({ success: true, segments });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.createSegment = async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ success: false, message: 'Segment name is required' });
    const { filters, error } = validateFilters(req.body?.filters);
    if (error) return res.status(400).json({ success: false, message: error });

    const exists = await ContactSegment.findOne({ userId: req.user._id, name });
    if (exists) return res.status(400).json({ success: false, message: 'A segment with this name already exists' });

    const baseFilter = { ...buildSegmentFilter(filters), userId: req.user._id };
    const count = await Contact.countDocuments(baseFilter);

    const segment = await ContactSegment.create({
      userId: req.user._id,
      tenantId: req.tenant._id,
      name,
      description: String(req.body?.description || '').trim(),
      filters,
      contactCount: count
    });
    res.status(201).json({ success: true, segment });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.updateSegment = async (req, res) => {
  try {
    const segment = await ContactSegment.findOne({ _id: req.params.id, userId: req.user._id });
    if (!segment) return res.status(404).json({ success: false, message: 'Segment not found' });

    const updates = {};
    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ success: false, message: 'Segment name cannot be empty' });
      const clash = await ContactSegment.findOne({ userId: req.user._id, name, _id: { $ne: segment._id } });
      if (clash) return res.status(400).json({ success: false, message: 'A segment with this name already exists' });
      updates.name = name;
    }
    if (req.body?.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body?.filters !== undefined) {
      const { filters, error } = validateFilters(req.body.filters);
      if (error) return res.status(400).json({ success: false, message: error });
      updates.filters = filters;
    }
    Object.assign(segment, updates);
    segment.contactCount = await Contact.countDocuments({ ...buildSegmentFilter(segment.filters), userId: req.user._id });
    await segment.save();
    res.json({ success: true, segment });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.deleteSegment = async (req, res) => {
  try {
    const segment = await ContactSegment.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!segment) return res.status(404).json({ success: false, message: 'Segment not found' });
    res.json({ success: true, message: 'Segment deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

// Resolve a segment to its contacts (id + name + phone), capped for safety.
exports.resolveSegment = async (req, res) => {
  try {
    const segment = await ContactSegment.findOne({ _id: req.params.id, userId: req.user._id });
    if (!segment) return res.status(404).json({ success: false, message: 'Segment not found' });
    const limit = Math.min(5000, Math.max(1, parseInt(req.query.limit, 10) || 500));
    const contacts = await Contact.find({ ...buildSegmentFilter(segment.filters), userId: req.user._id })
      .select('name phone')
      .limit(limit)
      .lean();
    await ContactSegment.findByIdAndUpdate(segment._id, { contactCount: contacts.length, lastUsedAt: new Date() });
    res.json({ success: true, count: contacts.length, contacts });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};
