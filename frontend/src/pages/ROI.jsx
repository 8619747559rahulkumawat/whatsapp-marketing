import { useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import { HiOutlineChartBar, HiOutlineCreditCard, HiOutlineTrendingUp } from 'react-icons/hi';

export default function ROI() {
  const [costs, setCosts] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchData = useCallback(async () => {
    try {
      const [cRes, fRes] = await Promise.all([API.get('/roi/campaign-costs'), API.get('/roi/financial')]);
      if (cRes.data.success) setCosts(cRes.data.campaigns);
      if (fRes.data.success) setSummary(fRes.data.summary);
    } catch { console.error('Failed to load ROI data'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  if (loading) return <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500" /></div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2"><HiOutlineChartBar /> Campaign ROI & Finance</h1>
        <p className="text-gray-400 text-sm mt-1">Real cost per campaign, ledger totals, and revenue-based ROI. Open a campaign to calculate ROI.</p>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Credits Spent', value: summary.creditsSpent, color: 'text-purple-400', icon: <HiOutlineCreditCard /> },
            { label: 'Credits Recharged', value: summary.creditsAdded, color: 'text-blue-400', icon: <HiOutlineCreditCard /> },
            { label: 'Messages Sent', value: summary.messagesSent, color: 'text-white', icon: <HiOutlineTrendingUp /> },
            { label: 'Messages Delivered', value: summary.messagesDelivered, color: 'text-green-400', icon: <HiOutlineTrendingUp /> },
          ].map((s, idx) => (
            <div key={idx} className="glass-card p-4 text-center">
              <p className="text-gray-400 flex items-center justify-center gap-1 text-sm">{s.icon} {s.label}</p>
              <p className={`text-2xl font-bold mt-2 ${s.color}`}>{s.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="glass-card overflow-hidden">
        <div className="p-2 sm:p-4 border-b border-white/5">
          <h3 className="text-white font-semibold">Campaign Costs</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="table-header">
                <th className="p-2 sm:p-3 text-left">Campaign</th>
                <th className="p-2 sm:p-3 text-left">Sent</th>
                <th className="p-2 sm:p-3 text-left">Delivered</th>
                <th className="p-2 sm:p-3 text-left">Failed</th>
                <th className="p-2 sm:p-3 text-left">Est. Cost</th>
                <th className="p-2 sm:p-3 text-left"></th>
              </tr>
            </thead>
            <tbody>
              {costs.map((c) => (
                <tr key={String(c.campaignId)} className="table-row">
                  <td className="p-2 sm:p-3 text-gray-300 whitespace-nowrap">{c.campaignName || c.campaignId}</td>
                  <td className="p-2 sm:p-3 text-gray-300">{c.messagesSent}</td>
                  <td className="p-2 sm:p-3 text-green-400">{c.delivered}</td>
                  <td className="p-2 sm:p-3 text-red-400">{c.failed}</td>
                  <td className="p-2 sm:p-3 text-purple-400 whitespace-nowrap">{c.estimatedCostCredits} credits</td>
                  <td className="p-2 sm:p-3">
                    <a href={`/campaigns/${c.campaignId}`} className="text-purple-400 text-sm hover:text-purple-300">Calculate ROI →</a>
                  </td>
                </tr>
              ))}
              {costs.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-gray-500">No campaigns with message activity yet</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
