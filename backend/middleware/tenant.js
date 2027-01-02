const mongoose = require('mongoose');
const Tenant = require('../models/Tenant');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');

const tenantMiddleware = async (req, res, next) => {
  try {
    // Check if user is attached to request (from auth middleware)
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    // For super admin, allow access to all tenants or bypass tenant restrictions
    if (req.user.role === 'super_admin') {
      // Super admin can access any tenant by specifying tenantId in header or query
      const tenantId = req.headers['x-tenant-id'] || req.query.tenantId;
      if (tenantId) {
        if (!mongoose.Types.ObjectId.isValid(tenantId)) {
          return res.status(400).json({ success: false, message: 'Invalid tenant ID format' });
        }
        const tenant = await Tenant.findById(tenantId);
        if (!tenant) {
          return res.status(404).json({ success: false, message: 'Tenant not found' });
        }
        req.tenant = tenant;
        // Audit log: super admin accessing another tenant
        AuditLog.create({
          tenantId: req.user.tenantId,
          userId: req.user._id,
          action: 'super_admin_tenant_switch',
          resource: 'tenant',
          resourceId: tenantId,
          details: { targetTenant: tenant.name, path: req.originalUrl }
        }).catch((err) => console.error('[Tenant] Audit log error:', err.message));
      } else if (req.user.tenantId) {
        const tenant = await Tenant.findById(req.user.tenantId);
        if (!tenant) {
          return res.status(404).json({ success: false, message: 'Tenant not found' });
        }
        req.tenant = tenant;
      }
      next();
      return;
    }

    // For regular users, use their associated tenant. The tenant doc is
    // resolved separately and req.user is left untouched: replacing it with a
    // populated copy would leak the full tenant object into any document that
    // saves req.user.tenantId (it must stay the bare tenant id).
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (!user.tenantId) {
      return res.status(400).json({ success: false, message: 'User not associated with any tenant' });
    }

    const tenant = await Tenant.findById(user.tenantId);
    if (!tenant) {
      return res.status(404).json({ success: false, message: 'Tenant not found' });
    }
    req.tenant = tenant;
    next();
  } catch (err) {
    console.error('Tenant middleware error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Optional: Tenant validation middleware for routes that require specific tenant access
const validateTenantAccess = (requiredTenantId) => {
  return async (req, res, next) => {
    try {
      if (req.user.role === 'super_admin') {
        // Super admin can access any tenant
        next();
        return;
      }

      // Check if user belongs to the required tenant
      if (req.tenant._id.toString() !== requiredTenantId.toString()) {
        return res.status(403).json({ 
          success: false, 
          message: 'Access denied: Insufficient tenant permissions' 
        });
      }
      
      next();
    } catch (err) {
      console.error('Tenant validation error:', err);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  };
};

module.exports = { tenantMiddleware, validateTenantAccess };