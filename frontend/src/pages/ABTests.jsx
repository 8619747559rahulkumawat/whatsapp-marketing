import { useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import { HiOutlinePlus, HiOutlineTrash, HiOutlinePaperAirplane, HiOutlineFlag, HiOutlineChartBar } from 'react-icons/hi';

export default function ABTests() {
  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', baseCampaignId: '', variantSize: 50, a: '', b: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fetchTests = useCallback(async () => {
    try {
      const { data } = await API.get('/ab-tests');
      if (data.success) setTests(data.tests);
    } catch { console.error('Failed to load A/B tests'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchTests(); }, [fetchTests]);

  const campaigns = [];
  // Campaigns list fetched lazily for the select
  useEffect(() => {
    API.get('/campaigns?limit=100').then((r) => { if (r.data.success) campaigns.push(...r.data.campaigns); }).catch(() => {});
  }, []);

  const create = async (e) => {
    e.preventDefault();
    setError(''); setNotice('');
    if (!form.a.trim() || !form.b.trim()) { setError('Both variant A and variant B messages are required'); return; }
    try {
      const { data } = await API.post('/ab-tests', {
        name: form.name,
        baseCampaignId: form.baseCampaignId,
        variantSize: Number(form.variantSize),
        variants: [{ label: 'A', message: form.a }, { label: 'B', message: form.b }]
      });
      if (data.success) { setNotice('A/B test created'); setShowForm(false); setForm({ name: '', baseCampaignId: '', variantSize: 50, a: '', b: '' }); fetchTests(); }
      else setError(data.message || 'Failed to create test');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  const start = async (test) => {
    setError(''); setNotice('');
    try {
      const { data } = await API.post(`/ab-tests/${test._id}/start`, {});
      if (data.success) { setNotice('A/B test started — variants are being sent'); fetchTests(); }
      else setError(data.message || 'Failed to start test');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  const finish = async (test) => {
    setError(''); setNotice('');
    try {
      const { data } = await API.post(`/ab-tests/${test._id}/finish`, {});
      if (data.success) { setNotice(`Test completed — winner: ${data.test.winnerLabel || 'none'}`); fetchTests(); }
      else setError(data.message || 'Failed to finish test');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  const remove = async (test) => {
    if (!window.confirm(`Delete A/B test "${test.name}"?`)) return;
    try {
      const { data } = await API.delete(`/ab-tests/${test._id}`);
      if (data.success) { setNotice('Test deleted'); fetchTests(); }
      else setError(data.message || 'Failed to delete');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2"><HiOutlineChartBar /> A/B Testing</h1>
          <p className="text-gray-400 text-sm mt-1">Compare two message variants; the winner is picked from real delivery and read records</p>
        </div>
        <button onClick={() => setShowForm(!showForm)}
          className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium transition-colors flex items-center gap-2">
          <HiOutlinePlus /> New Test
        </button>
      </div>

      {notice && <div className="p-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-300 text-sm">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      {showForm && (
        <form onSubmit={create} className="glass-card p-4 sm:p-6 space-y-4">
          <h3 className="text-white font-semibold">New A/B Test</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-gray-400 text-sm mb-1">Test name *</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Base campaign</label>
              <select value={form.baseCampaignId} onChange={(e) => setForm({ ...form, baseCampaignId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500">
                <option value="">— optional —</option>
                {campaigns.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Contacts per variant</label>
              <input type="number" min="1" max="250" value={form.variantSize} onChange={(e) => setForm({ ...form, variantSize: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-gray-400 text-sm mb-1">Variant A message *</label>
              <textarea value={form.a} onChange={(e) => setForm({ ...form, a: e.target.value })} rows={3} required
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Variant B message *</label>
              <textarea value={form.b} onChange={(e) => setForm({ ...form, b: e.target.value })} rows={3} required
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
          </div>
          <div className="flex gap-3">
            <button type="submit" className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium transition-colors">Create Test</button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10">Cancel</button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500" /></div>
      ) : tests.length === 0 ? (
        <div className="glass-card p-12 text-center text-gray-400">No A/B tests yet. Create one to compare message variants.</div>
      ) : (
        <div className="space-y-4">
          {tests.map((t) => (
            <div key={t._id} className="glass-card p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-white font-semibold">{t.name}</h3>
                  <p className="text-gray-400 text-sm mt-1 capitalize">Status: {t.status}</p>
                </div>
                <button onClick={() => remove(t)} className="text-red-400 hover:text-red-300 p-1"><HiOutlineTrash /></button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {t.variants.map((v) => (
                  <div key={v.label} className="p-4 rounded-xl bg-white/5">
                    <p className="text-purple-300 font-semibold mb-1">Variant {v.label}{t.winnerLabel === v.label && ' 🏆 Winner'}</p>
                    <p className="text-gray-300 text-sm whitespace-pre-wrap">{v.message}</p>
                    <div className="grid grid-cols-2 gap-2 mt-3 text-center">
                      {[
                        { label: 'Sent', value: v.sentCount, color: 'text-white' },
                        { label: 'Delivered', value: v.deliveredCount, color: 'text-green-400' },
                        { label: 'Read', value: v.readCount, color: 'text-blue-400' },
                        { label: 'Failed', value: v.failedCount, color: 'text-red-400' },
                      ].map((s) => (
                        <div key={s.label} className="p-2 rounded-lg bg-white/5">
                          <p className={`text-lg font-bold ${s.color}`}>{s.value}</p>
                          <p className="text-gray-400 text-xs">{s.label}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                {t.status === 'draft' && (
                  <button onClick={() => start(t)} className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-sm flex items-center gap-1">
                    <HiOutlinePaperAirplane /> Start
                  </button>
                )}
                {t.status === 'running' && (
                  <button onClick={() => finish(t)} className="px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 text-white text-sm flex items-center gap-1">
                    <HiOutlineFlag /> Finish &amp; pick winner
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
