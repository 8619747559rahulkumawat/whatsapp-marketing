import { useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import { HiOutlineClock, HiOutlineCheckCircle, HiOutlineXCircle, HiOutlineShieldCheck } from 'react-icons/hi';

export default function FrequencyCap() {
  const [cap, setCap] = useState({ enabled: false, perContactDaily: 3, perContactWeekly: 15 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [checkPhone, setCheckPhone] = useState('');
  const [verdict, setVerdict] = useState(null);

  const fetchCap = useCallback(async () => {
    try {
      const { data } = await API.get('/frequency-caps');
      if (data.success) setCap(data.cap);
    } catch { console.error('Failed to load cap config'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchCap(); }, [fetchCap]);

  const save = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      const { data } = await API.put('/frequency-caps', cap);
      if (data.success) { setCap({ enabled: data.cap.enabled, perContactDaily: data.cap.perContactDaily, perContactWeekly: data.cap.perContactWeekly }); setNotice('Frequency cap configuration saved'); }
      else setError(data.message || 'Failed to save');
    } catch (err) { setError(err.response?.data?.message || err.message); } finally { setSaving(false); }
  };

  const runCheck = async () => {
    if (!checkPhone) return;
    setVerdict(null);
    try {
      const { data } = await API.get(`/frequency-caps/check?phone=${encodeURIComponent(checkPhone)}`);
      if (data.success) setVerdict(data);
      else setError(data.message || 'Check failed');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  if (loading) return <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500" /></div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2"><HiOutlineShieldCheck /> Frequency Capping</h1>
        <p className="text-gray-400 text-sm mt-1">Limit messages per contact per day/week — enforced before any send, so capped contacts are never charged</p>
      </div>

      {notice && <div className="p-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-300 text-sm">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      <div className="glass-card p-4 sm:p-6 space-y-5">
        <label className="flex items-center justify-between p-4 rounded-xl bg-white/5 cursor-pointer">
          <div>
            <p className="text-white font-medium">Enable frequency capping</p>
            <p className="text-gray-400 text-sm">When on, send paths skip contacts that hit the limits</p>
          </div>
          <input
            type="checkbox" checked={cap.enabled}
            onChange={(e) => setCap({ ...cap, enabled: e.target.checked })}
            className="w-12 h-6 rounded appearance-none cursor-pointer checked:bg-purple-600 checked:border-purple-600 border-white/20 bg-white/5"
          />
        </label>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-gray-400 text-sm mb-1">Messages per contact per day (0 = unlimited)</label>
            <input type="number" min="0" max="10000" value={cap.perContactDaily}
              onChange={(e) => setCap({ ...cap, perContactDaily: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
          </div>
          <div>
            <label className="block text-gray-400 text-sm mb-1">Messages per contact per week (0 = unlimited)</label>
            <input type="number" min="0" max="10000" value={cap.perContactWeekly}
              onChange={(e) => setCap({ ...cap, perContactWeekly: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
          </div>
        </div>

        <button onClick={save} disabled={saving}
          className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-medium transition-colors">
          {saving ? 'Saving…' : 'Save Configuration'}
        </button>
      </div>

      <div className="glass-card p-4 sm:p-6">
        <h3 className="text-white font-semibold mb-4 flex items-center gap-2"><HiOutlineClock /> Dry-run check</h3>
        <div className="flex flex-col sm:flex-row gap-3">
          <input value={checkPhone} onChange={(e) => setCheckPhone(e.target.value)} placeholder="Phone number, e.g. +919876543210"
            className="flex-1 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
          <button onClick={runCheck}
            className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-gray-200 hover:bg-white/10 font-medium">
            Check
          </button>
        </div>
        {verdict && (
          <div className={`mt-4 p-4 rounded-xl flex items-center gap-3 ${verdict.allowed ? 'bg-green-500/10 border border-green-500/30' : 'bg-red-500/10 border border-red-500/30'}`}>
            {verdict.allowed ? <HiOutlineCheckCircle className="text-green-400" /> : <HiOutlineXCircle className="text-red-400" />}
            <div>
              <p className={`font-medium ${verdict.allowed ? 'text-green-300' : 'text-red-300'}`}>
                {verdict.allowed ? `Allowed — ${verdict.remaining} messages remaining` : `Blocked — ${verdict.reason}`}
              </p>
              <p className="text-gray-400 text-sm">{verdict.phone}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
