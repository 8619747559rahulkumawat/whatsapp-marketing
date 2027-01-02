import { useState, useCallback } from 'react';
import API from '../utils/api';
import { HiOutlineChatAlt2, HiOutlineLightningBolt, HiOutlineCheckCircle, HiOutlineXCircle } from 'react-icons/hi';

export default function NLCommands() {
  const [command, setCommand] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);

  const run = useCallback(async (text, confirm = false) => {
    setBusy(true); setError(''); setResult(null);
    try {
      const { data } = await API.post('/ai/commands/command', { command: text, confirm });
      if (data.success) {
        setResult(data);
        setHistory((h) => [{ command: text, intent: data.intent, confirmRequired: data.confirmRequired, answer: data.answer }, ...h].slice(0, 12));
        if (data.confirmRequired) {
          setCommand('');
        }
      } else setError(data.message || 'Command failed');
    } catch (err) { setError(err.response?.data?.message || err.message); }
    setBusy(false);
  }, []);

  const onSubmit = (e) => { e.preventDefault(); if (command.trim()) run(command.trim()); };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2"><HiOutlineChatAlt2 /> AI Commands</h1>
        <p className="text-gray-400 text-sm mt-1">Ask in plain English or Hindi-style phrasing. Read commands run instantly; write commands require confirmation first.</p>
      </div>

      <form onSubmit={onSubmit} className="glass-card p-4 sm:p-6 space-y-3">
        <div className="flex gap-3">
          <input
            value={command} onChange={(e) => setCommand(e.target.value)}
            placeholder='e.g. "Show my best-performing campaigns" or "Find customers who have not replied"'
            className="flex-1 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500"
          />
          <button type="submit" disabled={busy}
            className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-medium transition-colors flex items-center gap-2">
            <HiOutlineLightningBolt /> Run
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {['Show my best-performing campaigns', 'Analyze my campaign ROI', 'Find customers who have not replied', "Show today's sales leads", 'Create a campaign for Jaipur customers'].map((s) => (
            <button key={s} type="button" onClick={() => setCommand(s)}
              className="px-2.5 py-1 rounded-full text-xs bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10">{s}</button>
          ))}
        </div>
      </form>

      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      {result && (
        <div className="glass-card p-4 sm:p-6 space-y-3">
          <div className="flex items-center gap-2">
            <span className="badge badge-info">{result.intent}</span>
            {result.confirmRequired
              ? <span className="badge badge-warning flex items-center gap-1"><HiOutlineLightningBolt /> Confirm required</span>
              : <span className="badge badge-success flex items-center gap-1"><HiOutlineCheckCircle /> Executed</span>}
          </div>
          <p className="text-gray-200 whitespace-pre-wrap">{result.answer}</p>
          {result.confirmRequired && (
            <div className="flex gap-3">
              <button onClick={() => run(command.trim(), true)}
                className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium transition-colors">Confirm &amp; execute</button>
              <button onClick={() => { setResult(null); setCommand(''); }}
                className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10">Cancel</button>
            </div>
          )}
          {result.data && result.data.campaigns && (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr className="table-header">
                  <th className="p-2 text-left">Campaign</th><th className="p-2 text-left">Sent</th><th className="p-2 text-left">Delivered</th><th className="p-2 text-left">Read</th>
                </tr></thead>
                <tbody>
                  {result.data.campaigns.map((c, i) => (
                    <tr key={i} className="table-row">
                      <td className="p-2 text-gray-300">{c.name}</td>
                      <td className="p-2 text-gray-300">{c.sent}</td>
                      <td className="p-2 text-green-400">{c.delivered}</td>
                      <td className="p-2 text-blue-400">{c.read}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="glass-card p-4 sm:p-6">
          <h3 className="text-white font-semibold mb-3">Recent commands</h3>
          {history.map((h, i) => (
            <div key={i} className="py-2 border-b border-white/5 last:border-0">
              <p className="text-purple-300 text-sm font-medium">{h.command}</p>
              <p className="text-gray-400 text-sm mt-1">{h.answer}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
