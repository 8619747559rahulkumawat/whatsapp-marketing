import { useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import { HiOutlineRefresh, HiOutlinePhone, HiOutlineDocumentText, HiOutlineExclamationCircle, HiOutlineCheckCircle } from 'react-icons/hi';

const ratingColor = (r) => r === 'GREEN' ? 'badge-success' : r === 'YELLOW' ? 'badge-warning' : r === 'RED' ? 'badge-danger' : 'badge-info';

export default function CloudAccount() {
  const [account, setAccount] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [errors, setErrors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const fetchAll = useCallback(async () => {
    try {
      const [a, t, e] = await Promise.all([
        API.get('/cloud-account/account'),
        API.get('/cloud-account/templates'),
        API.get('/cloud-account/errors')
      ]);
      if (a.data.success) setAccount(a.data.account);
      if (t.data.success) setTemplates(t.data.templates);
      if (e.data.success) setErrors(e.data.recentErrors);
    } catch { console.error('Failed to load Cloud account'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const sync = async (kind) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await API.post(`/cloud-account/${kind}/sync`, {});
      if (data.success) {
        setNotice(kind === 'account' ? 'Account synced' : `Synced ${data.synced} templates (${data.created} new, ${data.updated} updated)`);
        fetchAll();
      } else setError(data.message || 'Sync failed');
    } catch (err) { setError(err.response?.data?.message || err.message); }
    setBusy(false);
  };

  if (loading) return <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500" /></div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2"><HiOutlinePhone /> Meta Cloud API</h1>
        <p className="text-gray-400 text-sm mt-1">Live account, phone number, template and API-error state from the official WhatsApp Cloud API</p>
      </div>

      {notice && <div className="p-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-300 text-sm">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      <div className="glass-card p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-white font-semibold">Phone Number</h3>
          <button onClick={() => sync('account')} disabled={busy}
            className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm flex items-center gap-1">
            <HiOutlineRefresh /> Sync
          </button>
        </div>
        {account ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'Phone Number ID', value: account.phoneNumberId, color: 'text-white' },
              { label: 'Display Number', value: account.displayPhoneNumber || '—', color: 'text-gray-300' },
              { label: 'Status', value: account.status, color: 'text-green-400' },
              { label: 'Quality Rating', value: account.qualityRating, color: 'text-white' },
            ].map((s, i) => (
              <div key={i} className="text-center p-4 rounded-xl bg-white/5">
                <p className={`text-sm font-semibold ${s.color}`}>{s.value}</p>
                <p className="text-gray-400 text-xs mt-1">{s.label}</p>
              </div>
            ))}
          </div>
        ) : <p className="text-gray-400 text-sm">Not synced yet — click Sync to fetch live Meta account state.</p>}
      </div>

      <div className="glass-card p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-white font-semibold">Message Templates</h3>
          <button onClick={() => sync('templates')} disabled={busy}
            className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm flex items-center gap-1">
            <HiOutlineRefresh /> Sync
          </button>
        </div>
        {templates.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr className="table-header">
                <th className="p-2 text-left">Name</th><th className="p-2 text-left">Language</th>
                <th className="p-2 text-left">Status</th><th className="p-2 text-left">Quality</th>
              </tr></thead>
              <tbody>
                {templates.map((t) => (
                  <tr key={`${t.templateName}-${t.language}`} className="table-row">
                    <td className="p-2 text-gray-300 whitespace-nowrap">{t.templateName}</td>
                    <td className="p-2 text-gray-400">{t.language}</td>
                    <td className="p-2"><span className={`badge ${t.status === 'APPROVED' ? 'badge-success' : t.status === 'REJECTED' ? 'badge-danger' : 'badge-warning'}`}>{t.status}</span></td>
                    <td className="p-2"><span className={`badge ${ratingColor(t.qualityRating)}`}>{t.qualityRating}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-gray-400 text-sm">No templates synced yet.</p>}
      </div>

      <div className="glass-card p-4 sm:p-6">
        <h3 className="text-white font-semibold mb-4 flex items-center gap-2"><HiOutlineExclamationCircle /> API Error Monitoring</h3>
        {errors.length > 0 ? (
          <div className="space-y-2">
            {errors.map((e, i) => (
              <div key={i} className="p-3 rounded-lg bg-red-500/5 border border-red-500/20">
                <p className="text-red-300 text-sm font-medium">{e.errorCode} — {e.errorMessage}</p>
                <p className="text-gray-400 text-xs mt-1">{new Date(e.occurredAt).toLocaleString()}</p>
              </div>
            ))}
          </div>
        ) : <p className="text-gray-400 text-sm flex items-center gap-1"><HiOutlineCheckCircle className="text-green-400" /> No recent API errors recorded</p>}
      </div>
    </div>
  );
}
