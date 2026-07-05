const AutomationFlow = require('../models/AutomationFlow');
const aiService = require('./aiService');

const intentCache = new Map();
const CACHE_TTL = 60000;
const CACHE_MAX_SIZE = 100;

const trimCache = () => {
  const now = Date.now();
  for (const [key, val] of intentCache) {
    if (now - val.ts > CACHE_TTL * 2) intentCache.delete(key);
  }
  if (intentCache.size <= CACHE_MAX_SIZE) return;
  const keys = [...intentCache.keys()].sort((a, b) => intentCache.get(a).ts - intentCache.get(b).ts);
  const toDelete = intentCache.size - CACHE_MAX_SIZE;
  for (let i = 0; i < toDelete && i < keys.length; i++) {
    intentCache.delete(keys[i]);
  }
};

setInterval(trimCache, CACHE_TTL);

const getIntentFlows = async (tenantId) => {
  const cacheKey = `intent_flows_${tenantId}`;
  const cached = intentCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.flows;

  const flows = await AutomationFlow.find({
    tenantId,
    status: 'active',
    'trigger.type': 'message_received'
  }).lean();

  const intentFlows = flows.filter(f => f.trigger?.config?.intentDetection);

  intentCache.set(cacheKey, { flows: intentFlows, ts: Date.now() });
  trimCache();
  return intentFlows;
};

const matchIntent = async (message, tenantId) => {
  const flows = await getIntentFlows(tenantId);
  if (flows.length === 0) return null;

  const intents = flows.map(f => ({
    id: f._id.toString(),
    name: f.name,
    description: f.trigger?.config?.intentDescription || f.name,
    keywords: f.trigger?.config?.keywords || [],
    useAI: f.trigger?.config?.useAIDetection !== false
  }));

  for (const intent of intents) {
    if (intent.keywords && intent.keywords.length > 0) {
      const msgLower = message.toLowerCase();
      const matched = intent.keywords.some(kw => msgLower.includes(kw.toLowerCase()));
      if (matched) return intent;
    }
  }

  if (intents.some(i => i.useAI)) {
    const detected = await aiService.detectIntent(message, intents);
    if (detected !== 'unknown') {
      return intents.find(i => i.name === detected) || null;
    }
  }

  return null;
};

const clearCache = (tenantId) => {
  if (tenantId) {
    intentCache.delete(`intent_flows_${tenantId}`);
  } else {
    intentCache.clear();
  }
};

module.exports = { matchIntent, clearCache, getIntentFlows };
