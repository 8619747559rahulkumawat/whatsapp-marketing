import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import API from '../utils/api';
import { HiOutlineClipboardList, HiOutlinePlus } from 'react-icons/hi';

const STATUS_OPTIONS = ['open', 'in_progress', 'pending', 'awaiting_feedback', 'resolved', 'closed'];
const PRIORITY_OPTIONS = ['low', 'medium', 'high', 'urgent'];

const statusBadge = (s) =>
  s === 'resolved' || s === 'closed' ? 'badge-success' :
  s === 'open' ? 'badge-warning' :
  s === 'in_progress' ? 'badge-info' : 'badge-purple';

const priorityBadge = (p) =>
  p === 'urgent' ? 'badge-danger' :
  p === 'high' ? 'badge-warning' :
  p === 'low' ? 'badge-info' : 'badge-purple';

export default function Tickets() {
  const [tickets, setTickets] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState('all'); // 'all' | 'my'
  const [statusFilter, setStatusFilter] = useState('');
  const [selected, setSelected] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ subject: '', description: '', priority: 'medium' });
  const [noteText, setNoteText] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState('');

  const flash = (msg, ok = true) => {
    setBanner({ text: msg, ok });
    setTimeout(() => setBanner(''), 5000);
  };

  const fetchTickets = async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      const { data } = await API.get(scope === 'my' ? `/support/my${qs ? `?${qs}` : ''}` : `/support/all${qs ? `?${qs}` : ''}`);
      if (data.success) {
        setTickets(data.tickets || []);
        setSelected(prev => (prev ? (data.tickets || []).find(t => t._id === prev._id) || prev : null));
      }
    } catch (err) {
      flash(err.response?.data?.message || 'Failed to load tickets', false);
    } finally { setLoading(false); }
  };

  const fetchMembers = async () => {
    try {
      const { data } = await API.get('/team?limit=100');
      if (data.success) setMembers((data.members || []).filter(m => m.userId?._id));
    } catch { /* assignee list is optional */ }
  };

  useEffect(() => { fetchTickets(); }, [scope, statusFilter]);
  useEffect(() => { fetchMembers(); }, []);

  useEffect(() => {
    setAssigneeId(selected?.assignedTo?._id || '');
  }, [selected?._id]);

  const patchTicket = (updated) => {
    setSelected(updated);
    setTickets(prev => prev.map(t => (t._id === updated._id ? updated : t)));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await API.post('/support', form);
      if (!data.success) throw new Error(data.message || 'Create failed');
      setForm({ subject: '', description: '', priority: 'medium' });
      setShowForm(false);
      flash('Ticket created');
      fetchTickets();
    } catch (err) {
      flash(err.response?.data?.message || err.message || 'Create failed', false);
    } finally { setBusy(false); }
  };

  const handleStatus = async (status) => {
    if (!selected) return;
    setBusy(true);
    try {
      const { data } = await API.put(`/support/${selected._id}/status`, { status });
      if (!data.success) throw new Error(data.message || 'Update failed');
      patchTicket(data.ticket);
      flash('Ticket status updated');
    } catch (err) {
      flash(err.response?.data?.message || err.message || 'Update failed', false);
    } finally { setBusy(false); }
  };

  const handleAssign = async () => {
    if (!selected || !assigneeId) return;
    setBusy(true);
    try {
      const { data } = await API.put(`/support/${selected._id}/assign`, { assignedTo: assigneeId });
      if (!data.success) throw new Error(data.message || 'Assign failed');
      patchTicket(data.ticket);
      flash('Ticket assigned');
    } catch (err) {
      flash(err.response?.data?.message || err.message || 'Assign failed (assigning needs team-manager permission)', false);
    } finally { setBusy(false); }
  };

  const handleNote = async (e) => {
    e.preventDefault();
    if (!selected || !noteText.trim()) return;
    setBusy(true);
    try {
      const { data } = await API.post(`/support/${selected._id}/notes`, { text: noteText.trim() });
      if (!data.success) throw new Error(data.message || 'Note failed');
      patchTicket(data.ticket);
      setNoteText('');
      flash('Note added');
    } catch (err) {
      flash(err.response?.data?.message || err.message || 'Note failed', false);
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <HiOutlineClipboardList className="text-purple-400" /> Support Tickets
          </h1>
          <p className="text-gray-400 text-xs sm:text-sm mt-1">Track issues, assign owners, resolve with notes</p>
        </div>
        <button onClick={() => setShowForm(v => !v)} className="btn-primary px-3 sm:px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-medium flex items-center gap-1 sm:gap-2 self-start">
          <HiOutlinePlus size={14} /> New Ticket
        </button>
      </div>

      {banner && (
        <div className={`p-3 rounded-xl border text-sm ${banner.ok ? 'bg-green-500/10 border-green-500/20 text-green-400' : 'bg-red-500/10 border-red-500/20 text-red-400'}`}>{banner.text}</div>
      )}

      {showForm && (
        <motion.form initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} onSubmit={handleCreate} className="glass-card p-4 sm:p-5 space-y-3">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-1">Subject *</label>
            <input className="input-field" required placeholder="Brief summary of the issue" value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-1">Description</label>
            <textarea className="input-field h-24" placeholder="Details, steps to reproduce, links…" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Priority</label>
              <select className="input-field" value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>
                {PRIORITY_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <button type="submit" disabled={busy} className="btn-whatsapp px-4 py-2 rounded-xl text-white text-sm font-medium disabled:opacity-50">{busy ? 'Creating…' : 'Create Ticket'}</button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 rounded-xl border border-white/10 text-gray-300 text-sm">Cancel</button>
          </div>
        </motion.form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-white/10 overflow-hidden">
          <button onClick={() => setScope('all')} className={`px-3 py-2 text-xs sm:text-sm ${scope === 'all' ? 'bg-purple-600 text-white' : 'text-gray-300 hover:bg-white/5'}`}>All Tickets</button>
          <button onClick={() => setScope('my')} className={`px-3 py-2 text-xs sm:text-sm ${scope === 'my' ? 'bg-purple-600 text-white' : 'text-gray-300 hover:bg-white/5'}`}>Assigned to Me</button>
        </div>
        <select className="input-field !w-auto" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="">All Statuses</option>
          {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="glass-card overflow-hidden">
          <div className="divide-y divide-white/5">
            { !loading && tickets.length === 0 && <div className="p-8 text-center text-gray-500 text-sm">No tickets found</div> }
            {loading && <div className="p-8 text-center text-gray-500 text-sm">Loading…</div>}
            {tickets.map(t => (
              <button key={t._id} onClick={() => setSelected(t)} className={`w-full text-left p-3 sm:p-4 hover:bg-white/5 ${selected?._id === t._id ? 'bg-purple-600/10' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-white text-sm font-medium truncate">{t.subject}</p>
                  <span className={`badge ${priorityBadge(t.priority)} shrink-0`}>{t.priority}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  <span className={`badge ${statusBadge(t.status)}`}>{t.status.replace('_', ' ')}</span>
                  <span className="text-gray-500 text-xs">{t.userId?.name || 'Unknown'}</span>
                  <span className="text-gray-500 text-xs">{t.assignedTo?.name ? `→ ${t.assignedTo.name}` : 'Unassigned'}</span>
                  <span className="text-gray-600 text-xs">{new Date(t.createdAt).toLocaleDateString()}</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2">
          {selected ? (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass-card p-4 sm:p-5 space-y-4">
              <div>
                <h2 className="text-white font-semibold text-base sm:text-lg">{selected.subject}</h2>
                <p className="text-gray-500 text-xs mt-0.5">
                  {selected.userId?.name || 'Unknown'} · {new Date(selected.createdAt).toLocaleString()} · Priority: {selected.priority}
                </p>
              </div>

              {(selected.description || selected.message) && (
                <div className="rounded-xl bg-white/5 p-3 text-gray-300 text-sm whitespace-pre-wrap">{selected.description || selected.message}</div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Status</label>
                  <div className="flex gap-2">
                    <select className="input-field flex-1" value={selected.status} onChange={e => handleStatus(e.target.value)} disabled={busy}>
                      {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                    </select>
                  </div>
                  <p className="text-gray-600 text-xs mt-1">Status saves automatically on change.</p>
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Assign to team member</label>
                  <div className="flex gap-2">
                    <select className="input-field flex-1" value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
                      <option value="">Select member…</option>
                      {members.map(m => <option key={m._id} value={m.userId._id}>{m.userId.name} ({m.role})</option>)}
                    </select>
                    <button onClick={handleAssign} disabled={busy || !assigneeId} className="btn-primary px-3 py-2 rounded-xl text-white text-sm disabled:opacity-50">Assign</button>
                  </div>
                  <p className="text-gray-600 text-xs mt-1">Current: {selected.assignedTo?.name || 'Unassigned'}</p>
                </div>
              </div>

              <div>
                <h3 className="text-white text-sm font-medium mb-2">Internal Notes</h3>
                <div className="space-y-2">
                  {(selected.internalNotes || []).length === 0 && <p className="text-gray-500 text-xs">No notes yet</p>}
                  {(selected.internalNotes || []).map((n, i) => (
                    <div key={i} className="rounded-xl bg-white/5 p-3">
                      <p className="text-gray-300 text-sm whitespace-pre-wrap">{n.text}</p>
                      <p className="text-gray-600 text-xs mt-1">{n.addedByName || 'Team'} · {n.addedAt ? new Date(n.addedAt).toLocaleString() : ''}</p>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleNote} className="flex gap-2 mt-3">
                  <input className="input-field flex-1" placeholder="Add an internal note…" value={noteText} onChange={e => setNoteText(e.target.value)} />
                  <button type="submit" disabled={busy || !noteText.trim()} className="btn-whatsapp px-4 py-2 rounded-xl text-white text-sm disabled:opacity-50">Add Note</button>
                </form>
              </div>
            </motion.div>
          ) : (
            <div className="glass-card p-8 text-center text-gray-500 text-sm">Select a ticket to view details</div>
          )}
        </div>
      </div>
    </div>
  );
}
