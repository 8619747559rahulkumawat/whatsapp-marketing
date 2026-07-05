exports.previewMessage = async (req, res) => {
  try {
    const { template, variables = {} } = req.body;
    if (!template) return res.status(400).json({ success: false, message: 'Template text required' });

    const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapeHtml = (str) => String(str || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
    let rendered = template;
    for (const [key, val] of Object.entries(variables)) {
      const safeKey = escapeRegex(key);
      const escapedVal = escapeHtml(val);
      rendered = rendered.replace(new RegExp(`\\{\\{${safeKey}\\}\\}`, 'gi'), escapedVal);
      rendered = rendered.replace(new RegExp(`{${safeKey}}`, 'gi'), escapedVal);
    }

    res.json({ success: true, preview: rendered, characterCount: rendered.length });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};
