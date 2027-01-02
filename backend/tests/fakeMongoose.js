// In-memory mongoose replacement for integration testing.
// Supports the query surface the app actually uses: find/findOne/findById/
// findByIdAndUpdate/findOneAndUpdate/create/updateOne/updateMany/
// deleteOne/deleteMany/countDocuments/distinct/aggregate + chainable
// populate/sort/skip/limit/select/lean. No network, no real DB.

const crypto = require('crypto');

const newId = () => crypto.randomBytes(12).toString('hex');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof RegExp) && !(v instanceof Date);

const getField = (doc, path) => {
  if (doc == null) return undefined;
  if (!path.includes('.')) return doc[path];
  return path.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), doc);
};

const setField = (doc, path, value) => {
  const keys = path.split('.');
  let cur = doc;
  for (let i = 0; i < keys.length - 1; i++) {
    if (cur[keys[i]] == null || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
};

const asDate = (v) => {
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') { const d = new Date(v); return isNaN(d) ? null : d; }
  return null;
};

const asNumber = (v) => {
  if (typeof v === 'number') return v;
  const n = Number(v);
  return isNaN(n) ? null : n;
};

// --- filter matching -------------------------------------------------------

const matchCond = (docValue, cond) => {
  if (cond instanceof RegExp) return cond.test(String(docValue ?? ''));
  if (isObject(cond)) {
    for (const [op, opVal] of Object.entries(cond)) {
      switch (op) {
        case '$in':
          if (!opVal.some((v) => looseEq(docValue, v))) return false;
          break;
        case '$nin':
          if (opVal.some((v) => looseEq(docValue, v))) return false;
          break;
        case '$ne':
          if (looseEq(docValue, opVal)) return false;
          break;
        case '$exists':
          if ((docValue !== undefined) !== Boolean(opVal)) return false;
          break;
        case '$regex': {
          const re = opVal instanceof RegExp ? opVal : new RegExp(opVal, cond.$options || '');
          if (!re.test(String(docValue ?? ''))) return false;
          break;
        }
        case '$options':
          break;
        case '$gte':
          if (compareVals(docValue, opVal) < 0) return false;
          break;
        case '$gt':
          if (compareVals(docValue, opVal) <= 0) return false;
          break;
        case '$lte':
          if (compareVals(docValue, opVal) > 0) return false;
          break;
        case '$lt':
          if (compareVals(docValue, opVal) >= 0) return false;
          break;
        case '$size':
          if (!Array.isArray(docValue) || docValue.length !== opVal) return false;
          break;
        default:
          throw new Error(`fakeMongoose: unsupported operator ${op} in filter`);
      }
    }
    return true;
  }
  return looseEq(docValue, cond);
};

const looseEq = (a, b) => {
  if (a instanceof Date || b instanceof Date) {
    const da = asDate(a), db = asDate(b);
    if (!da || !db) return false;
    return da.getTime() === db.getTime();
  }
  return a === b;
};

const compareVals = (a, b) => {
  const da = asDate(a), db = asDate(b);
  if (da && db) return da.getTime() - db.getTime();
  const na = asNumber(a), nb = asNumber(b);
  if (na !== null && nb !== null && a !== '' && b !== '') return na - nb;
  return String(a ?? '') < String(b ?? '') ? -1 : String(a ?? '') > String(b ?? '') ? 1 : 0;
};

const matchDoc = (doc, filter) => {
  if (!filter) return true;
  if (filter.$or && !filter.$or.some((sub) => matchDoc(doc, sub))) return false;
  if (filter.$and && !filter.$and.every((sub) => matchDoc(doc, sub))) return false;
  if (filter.$nor && filter.$nor.some((sub) => matchDoc(doc, sub))) return false;
  for (const [path, cond] of Object.entries(filter)) {
    if (path === '$or' || path === '$and' || path === '$nor') continue;
    const docValue = getField(doc, path);
    if (cond && isObject(cond) && '$or' in cond) {
      if (!cond.$or.some((sub) => matchDoc(doc, sub))) return false;
      continue;
    }
    if (cond && isObject(cond) && '$and' in cond) {
      if (!cond.$and.every((sub) => matchDoc(doc, sub))) return false;
      continue;
    }
    if (cond && isObject(cond) && '$not' in cond) {
      if (matchCond(docValue, cond.$not)) return false;
      continue;
    }
    if (!matchCond(docValue, cond)) return false;
  }
  return true;
};

// --- aggregation expression evaluator --------------------------------------

const evalExpr = (expr, doc) => {
  if (expr === null || expr === undefined) return null;
  if (typeof expr === 'number' || typeof expr === 'boolean') return expr;
  if (typeof expr === 'string') {
    if (expr.startsWith('$')) return getField(doc, expr.slice(1));
    return expr;
  }
  if (Array.isArray(expr)) {
    // bare array = treated as list of expressions (used by $cond positional form)
    return expr;
  }
  if (isObject(expr)) {
    for (const [op, opVal] of Object.entries(expr)) {
      switch (op) {
        case '$sum': {
          if (opVal === 1) return 1;
          if (typeof opVal === 'number') return opVal;
          return asNumber(evalExpr(opVal, doc)) || 0;
        }
        case '$avg': {
          const v = evalExpr(opVal, doc);
          return asNumber(v) || 0;
        }
        case '$min': return evalExpr(opVal, doc);
        case '$max': return evalExpr(opVal, doc);
        case '$first': return evalExpr(opVal, doc);
        case '$last': return evalExpr(opVal, doc);
        case '$push': return evalExpr(opVal, doc);
        case '$cond': {
          if (Array.isArray(opVal)) {
            const [ifCond, thenVal, elseVal] = opVal;
            return truthy(evalExpr(ifCond, doc)) ? evalExpr(thenVal, doc) : evalExpr(elseVal, doc);
          }
          return truthy(evalExpr(opVal.if, doc)) ? evalExpr(opVal.then, doc) : evalExpr(opVal.else, doc);
        }
        case '$ifNull': {
          const v = evalExpr(opVal[0], doc);
          return v === null || v === undefined ? evalExpr(opVal[1], doc) : v;
        }
        case '$in': {
          const val = evalExpr(opVal[0], doc);
          return Array.isArray(opVal[1]) && opVal[1].some((v) => looseEq(val, v));
        }
        case '$nin': {
          const val = evalExpr(opVal[0], doc);
          return !(Array.isArray(opVal[1]) && opVal[1].some((v) => looseEq(val, v)));
        }
        case '$eq': return looseEq(evalExpr(opVal[0], doc), evalExpr(opVal[1], doc));
        case '$ne': return !looseEq(evalExpr(opVal[0], doc), evalExpr(opVal[1], doc));
        case '$gt': return compareVals(evalExpr(opVal[0], doc), evalExpr(opVal[1], doc)) > 0;
        case '$gte': return compareVals(evalExpr(opVal[0], doc), evalExpr(opVal[1], doc)) >= 0;
        case '$lt': return compareVals(evalExpr(opVal[0], doc), evalExpr(opVal[1], doc)) < 0;
        case '$lte': return compareVals(evalExpr(opVal[0], doc), evalExpr(opVal[1], doc)) <= 0;
        case '$add': return opVal.reduce((acc, e) => acc + (asNumber(evalExpr(e, doc)) || 0), 0);
        case '$subtract': return (asNumber(evalExpr(opVal[0], doc)) || 0) - (asNumber(evalExpr(opVal[1], doc)) || 0);
        case '$multiply': return (asNumber(evalExpr(opVal[0], doc)) || 0) * (asNumber(evalExpr(opVal[1], doc)) || 0);
        case '$year': { const d = asDate(evalExpr(opVal, doc)); return d ? d.getUTCFullYear() : null; }
        case '$month': { const d = asDate(evalExpr(opVal, doc)); return d ? d.getUTCMonth() + 1 : null; }
        case '$dayOfMonth': { const d = asDate(evalExpr(opVal, doc)); return d ? d.getUTCDate() : null; }
        case '$date': return asDate(evalExpr(opVal, doc));
        case '$dateToString': {
          const d = asDate(evalExpr(opVal.date, doc));
          if (!d) return null;
          const fmt = opVal.format || '%Y-%m-%dT%H:%M:%S.%LZ';
          return fmt
            .replace('%Y', d.getUTCFullYear())
            .replace('%m', String(d.getUTCMonth() + 1).padStart(2, '0'))
            .replace('%d', String(d.getUTCDate()).padStart(2, '0'))
            .replace('%H', String(d.getUTCHours()).padStart(2, '0'))
            .replace('%M', String(d.getUTCMinutes()).padStart(2, '0'))
            .replace('%S', String(d.getUTCSeconds()).padStart(2, '0'))
            .replace('%L', String(d.getUTCMilliseconds()).padStart(3, '0'))
            .replace('Z', 'Z');
        }
        case '$toString': return String(evalExpr(opVal, doc) ?? '');
        case '$toNumber': return asNumber(evalExpr(opVal, doc)) || 0;
        case '$size': { const v = evalExpr(opVal, doc); return Array.isArray(v) ? v.length : 0; }
        default:
          throw new Error(`fakeMongoose: unsupported aggregation operator ${op}`);
      }
    }
  }
  return expr;
};

const truthy = (v) => Boolean(v) && v !== 0;

// --- stores ----------------------------------------------------------------

const stores = new Map();
const modelMethods = new Map();

const getStore = (name) => {
  if (!stores.has(name)) {
    const arr = [];
    arr._name = name;
    stores.set(name, arr);
  }
  return stores.get(name);
};

// --- query -----------------------------------------------------------------

class Query {
  constructor(store, filter = {}, config = {}) {
    this.store = store;
    this.filter = filter;
    this._sort = null;
    this._skip = 0;
    this._limit = null;
    this._projection = null;
    this._mode = config.mode || 'many'; // many | one | update | delete
    this._update = config.update || null;
    this._opts = config.opts || {};
  }

  populate(path, select) {
    // Resolve reference(s) against the store named by convention: refs point
    // to another model's _ids. We resolve against every other store that
    // contains the id. Select limits the resolved doc fields.
    const resolver = (id) => {
      for (const [name, docs] of stores) {
        const hit = docs.find((d) => String(d._id) === String(id));
        if (hit) {
          const resolved = select ? Object.fromEntries(Object.entries(hit).filter(([k]) => k === '_id' || select.split(/\s+/).includes(k))) : hit;
          return resolved;
        }
      }
      return null;
    };
    this._populate = { path, resolver };
    return this;
  }

  sort(spec) { this._sort = spec; return this; }
  skip(n) { this._skip = Number(n) || 0; return this; }
  limit(n) { this._limit = Number(n) || null; return this; }
  select(fields) {
    this._projection = String(fields).split(/\s+/).map((f) => f.replace('-', '')).filter(Boolean);
    return this;
  }
  lean() { return this; }

  _applyProjection(doc) {
    if (!this._projection) return doc;
    const out = { _id: doc._id };
    for (const f of this._projection) {
      if (f === '_id') continue;
      const v = getField(doc, f);
      if (v !== undefined) setField(out, f, v);
    }
    return out;
  }

  _run() {
    let docs = this.store.filter((d) => matchDoc(d, this.filter));
    if (this._populate) {
      docs = docs.map((d) => {
        const out = { ...d };
        const ref = getField(d, this._populate.path);
        if (Array.isArray(ref)) out[this._populate.path] = ref.map((id) => this._populate.resolver(id)).filter(Boolean);
        else if (ref !== undefined && ref !== null) out[this._populate.path] = this._populate.resolver(ref);
        return out;
      });
    }
    if (this._sort) {
      const entries = Object.entries(this._sort);
      docs = [...docs].sort((a, b) => {
        for (const [path, dir] of entries) {
          const c = compareVals(getField(a, path), getField(b, path));
          if (c !== 0) return dir === -1 ? -c : c;
        }
        return 0;
      });
    }
    if (this._skip) docs = docs.slice(this._skip);
    if (this._limit != null) docs = docs.slice(0, this._limit);
    return docs.map((d) => this._applyProjection(d));
  }

  _exec() {
    if (this._mode === 'update' && this._update) {
      const hit = this.store.find((d) => matchDoc(d, this.filter));
      if (!hit) {
        if (this._opts.upsert) {
          const doc = { _id: newId(), createdAt: new Date(), _storeName: this.store._name, ...this.filter };
          applyUpdate(doc, this._update);
          doc.updatedAt = new Date();
          this.store.push(doc);
          decorate(doc, this.store._name);
          return this._opts.new ? cloneWithMethods(doc) : doc;
        }
        return null;
      }
      applyUpdate(hit, this._update);
      hit.updatedAt = new Date();
      return this._opts.new ? cloneWithMethods(hit) : hit;
    }
    if (this._mode === 'delete') {
      const idx = this.store.findIndex((d) => matchDoc(d, this.filter));
      if (idx < 0) return null;
      return { ...this.store.splice(idx, 1)[0] };
    }
    const docs = this._run();
    if (this._mode === 'one') return docs[0] || null;
    return docs;
  }

  then(resolve, reject) {
    Promise.resolve()
      .then(() => this._exec())
      .then(resolve, reject);
  }
}

// --- update operators -----------------------------------------------------

const applyUpdate = (doc, update) => {
  for (const [op, fields] of Object.entries(update)) {
    switch (op) {
      case '$set':
        for (const [k, v] of Object.entries(fields)) setField(doc, k, v);
        break;
      case '$unset':
        for (const k of Object.keys(fields)) setField(doc, k, undefined);
        break;
      case '$inc':
        for (const [k, v] of Object.entries(fields)) setField(doc, k, (asNumber(getField(doc, k)) || 0) + v);
        break;
      case '$push':
        for (const [k, v] of Object.entries(fields)) {
          const cur = getField(doc, k);
          setField(doc, k, Array.isArray(cur) ? [...cur, v] : [v]);
        }
        break;
      case '$addToSet':
        for (const [k, v] of Object.entries(fields)) {
          const cur = getField(doc, k);
          if (!Array.isArray(cur)) { setField(doc, k, [v]); continue; }
          if (!cur.some((x) => JSON.stringify(x) === JSON.stringify(v))) setField(doc, k, [...cur, v]);
        }
        break;
      default:
        // bare field assignment
        setField(doc, op, fields);
    }
  }
};

const decorate = (doc, name) => {
  const methods = modelMethods.get(name) || {};
  for (const [m, fn] of Object.entries(methods)) {
    if (typeof fn === 'function') doc[m] = fn.bind(doc);
  }
  if (!doc.toObject) doc.toObject = function () { return { ...this }; };
  if (!doc.toJSON) doc.toJSON = function () { return { ...this }; };
  if (!doc.save) doc.save = async () => {
    const store = stores.get(doc._storeName);
    const idx = store.findIndex((d) => String(d._id) === String(doc._id));
    if (idx >= 0) store[idx] = doc; else store.push(doc);
    return doc;
  };
  return doc;
};

// Clone a stored doc preserving its model methods (reads return fresh objects).
const cloneWithMethods = (doc) => {
  const out = { ...doc };
  return decorate(out, doc._storeName);
};

const createModel = (name, methods = {}) => {
  const store = getStore(name);
  const Model = function () {};
  modelMethods.set(name, methods);
  Model.modelName = name;

  Model.create = async (doc) => {
    const full = { _id: newId(), createdAt: new Date(), updatedAt: new Date(), __v: 0, _storeName: name, ...doc };
    decorate(full, name);
    store.push(full);
    return full;
  };
  Model.insertMany = async (docs) => docs.map((d) => Model.create(d)).then((arr) => arr);
  Model.find = (filter = {}) => new Query(store, filter);
  Model.findOne = (filter = {}) => new Query(store, filter, { mode: 'one' });
  Model.findById = (id) => new Query(store, { _id: id }, { mode: 'one' });
  Model.findOneAndUpdate = (filter, update, opts = {}) => new Query(store, filter, { mode: 'update', update, opts });
  Model.findByIdAndUpdate = (id, update, opts = {}) => new Query(store, { _id: id }, { mode: 'update', update, opts });
  Model.findByIdAndDelete = (id) => new Query(store, { _id: id }, { mode: 'delete' });
  Model.findOneAndDelete = (filter) => new Query(store, filter, { mode: 'delete' });
  Model.updateOne = async (filter, update) => {
    const hit = store.find((d) => matchDoc(d, filter));
    if (!hit) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(hit, update);
    hit.updatedAt = new Date();
    return { matchedCount: 1, modifiedCount: 1 };
  };
  Model.updateMany = async (filter, update) => {
    let n = 0;
    for (const d of store) if (matchDoc(d, filter)) { applyUpdate(d, update); d.updatedAt = new Date(); n++; }
    return { matchedCount: n, modifiedCount: n };
  };
  Model.deleteOne = async (filter) => {
    const idx = store.findIndex((d) => matchDoc(d, filter));
    if (idx < 0) return { deletedCount: 0 };
    store.splice(idx, 1);
    return { deletedCount: 1 };
  };
  Model.deleteMany = async (filter) => {
    const before = store.length;
    for (let i = store.length - 1; i >= 0; i--) if (matchDoc(store[i], filter)) store.splice(i, 1);
    return { deletedCount: before - store.length };
  };
  Model.countDocuments = async (filter = {}) => store.filter((d) => matchDoc(d, filter)).length;
  Model.distinct = async (field, filter = {}) => {
    const vals = store.filter((d) => matchDoc(d, filter)).map((d) => getField(d, field)).filter((v) => v !== undefined);
    return [...new Set(vals.map((v) => (v instanceof Date ? v.toISOString() : v)))];
  };
  Model.aggregate = async (pipeline) => {
    let docs = [...store];
    for (const stage of pipeline) {
      const [op, spec] = Object.entries(stage)[0];
      switch (op) {
        case '$match':
          docs = docs.filter((d) => matchDoc(d, spec));
          break;
        case '$sort': {
          const entries = Object.entries(spec);
          docs = [...docs].sort((a, b) => {
            for (const [path, dir] of entries) {
              const c = compareVals(getField(a, path), getField(b, path));
              if (c !== 0) return dir === -1 ? -c : c;
            }
            return 0;
          });
          break;
        }
        case '$skip': docs = docs.slice(Number(spec)); break;
        case '$limit': docs = docs.slice(0, Number(spec)); break;
        case '$group': {
          const groups = new Map();
          const fieldSpecs = Object.entries(spec).filter(([k]) => k !== '_id');
          for (const doc of docs) {
            const keyVal = evalExpr(spec._id, doc);
            const key = JSON.stringify(keyVal === undefined ? null : keyVal);
            if (!groups.has(key)) {
              const acc = {};
              for (const [field, expr] of fieldSpecs) acc[field] = null;
              groups.set(key, { _id: keyVal, acc });
            }
            const g = groups.get(key);
            for (const [field, expr] of fieldSpecs) {
              const opk = Object.keys(expr)[0];
              if (opk === '$sum') {
                if (expr.$sum === 1) g.acc[field] = (g.acc[field] || 0) + 1;
                else if (typeof expr.$sum === 'number') g.acc[field] = (g.acc[field] || 0) + expr.$sum;
                else g.acc[field] = (g.acc[field] || 0) + (asNumber(evalExpr(expr.$sum, doc)) || 0);
              } else if (opk === '$avg') {
                const v = asNumber(evalExpr(expr.$avg, doc));
                const sum = (g.acc[field]?._sum ?? 0) + (v || 0);
                g.acc[field] = { _sum: sum, _n: (g.acc[field]?._n ?? 0) + 1 };
              } else if (opk === '$push') {
                g.acc[field] = [...(g.acc[field] || []), evalExpr(expr.$push, doc)];
              } else if (opk === '$first') {
                if (g.acc[field] === null || g.acc[field] === undefined) g.acc[field] = evalExpr(expr.$first, doc);
              } else if (opk === '$last') {
                g.acc[field] = evalExpr(expr.$last, doc);
              } else if (opk === '$min') {
                const v = evalExpr(expr.$min, doc);
                g.acc[field] = g.acc[field] === null ? v : Math.min(g.acc[field], v);
              } else if (opk === '$max') {
                const v = evalExpr(expr.$max, doc);
                g.acc[field] = g.acc[field] === null ? v : Math.max(g.acc[field], v);
              } else {
                g.acc[field] = evalExpr(expr, doc);
              }
            }
          }
          docs = [...groups.values()].map((g) => {
            const out = { _id: g._id };
            for (const [k, v] of Object.entries(g.acc)) {
              out[k] = v && typeof v === 'object' && '_sum' in v ? v._sum / (v._n || 1) : v;
            }
            return out;
          });
          break;
        }
        case '$project': {
          docs = docs.map((d) => {
            const out = {};
            for (const [k, v] of Object.entries(spec)) {
              if (v === 0) continue;
              out[k] = getField(d, k.replace(/^[+-]/, ''));
            }
            return out;
          });
          break;
        }
        case '$unwind': {
          const path = String(spec).replace(/^\$/, '');
          docs = docs.flatMap((d) => (Array.isArray(getField(d, path)) ? getField(d, path).map((v) => ({ ...d, [path]: v })) : [d]));
          break;
        }
        default:
          throw new Error(`fakeMongoose: unsupported aggregation stage ${op}`);
      }
    }
    return docs;
  };

  for (const [m, fn] of Object.entries(methods)) Model.prototype ? null : null;
  Object.assign(Model, methods);
  return Model;
};

module.exports = { createModel, stores, matchDoc, evalExpr, newId };
