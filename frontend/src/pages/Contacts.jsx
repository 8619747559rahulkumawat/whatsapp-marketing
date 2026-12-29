import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import API from '../utils/api';
import { HiOutlinePlus, HiOutlineUpload, HiOutlineDownload, HiOutlineSearch, HiOutlineTrash } from 'react-icons/hi';
import { FaUsers, FaTag } from 'react-icons/fa';

export default function Contacts() {
  const [contacts, setContacts] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '', groups: [] });
  const [groupForm, setGroupForm] = useState({ name: '', description: '' });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [selected, setSelected] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [exportMsg, setExportMsg] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [sessions, setSessions] = useState([]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
    }, 500);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => { fetchData(); }, [page, search, groupFilter, statusFilter, countryFilter, tagFilter, sourceFilter, sessionFilter]);

  const sessionAutoRef = useRef(false);
  useEffect(() => {
    API.get('/sessions').then(r => {
      if (!r.data.success) return;
      const list = r.data.sessions || [];
      setSessions(list);
      // Default the session filter to the currently connected session so the
      // list and both exports show ONLY that WhatsApp number's contacts —
      // never a mix with previous sessions. The user's manual dropdown
      // choice afterwards is never overridden.
      if (!sessionAutoRef.current) {
        sessionAutoRef.current = true;
        let myId = '';
        try { myId = JSON.parse(localStorage.getItem('user') || '{}')?._id || ''; } catch {}
        const mine = myId ? list.filter(s => String(s.userId?._id || s.userId || '') === String(myId)) : list;
        const connected = mine.find(s => s.status === 'connected');
        if (connected?.sessionId) setSessionFilter(connected.sessionId);
      }
    }).catch(() => {});
  }, []);

  const fetchData = async () => {
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search) params.set('search', search);
      if (groupFilter) params.set('groupId', groupFilter);
      if (statusFilter) params.set('status', statusFilter);
      if (countryFilter) params.set('country', countryFilter);
      if (tagFilter) params.set('tag', tagFilter);
      if (sourceFilter) params.set('source', sourceFilter);
      if (sessionFilter) params.set('sessionId', sessionFilter);
      const [contRes, grpRes] = await Promise.all([
        API.get(`/contacts?${params.toString()}`),
        API.get('/contacts/groups')
      ]);
      if (contRes.data.success) { setContacts(contRes.data.contacts); setTotalPages(contRes.data.pagination.pages); setTotalCount(contRes.data.pagination.total || 0); }
      if (grpRes.data.success) setGroups(grpRes.data.groups);
    } catch { console.error("API Error"); } finally { setLoading(false); }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await API.post('/contacts', form);
      setShowModal(false);
      setForm({ name: '', phone: '', email: '', groups: [] });
      fetchData();
    } catch (err) { console.error(err); }
  };

  const handleDelete = async (id) => {
    if (!confirm('Delete this contact?')) return;
    try { await API.delete(`/contacts/${id}`); fetchData(); } catch (err) { console.error(err); }
  };

  const handleToggleOptOut = async (c) => {
    const optingOut = !c.isBlacklisted;
    if (!confirm(optingOut
      ? `Mark ${c.name || c.phone} as opted-out? Bulk messages will no longer be sent to them.`
      : `Allow messages to ${c.name || c.phone} again?`)) return;
    try {
      await API.put(`/contacts/${c._id}`, {
        isBlacklisted: optingOut,
        blacklistReason: optingOut ? 'Opted out manually from Contacts' : ''
      });
      fetchData();
    } catch (err) { console.error(err); alert('Failed to update opt-out status'); }
  };

  const handleImport = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const { data } = await API.post('/contacts/import', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      alert(`Imported: ${data.imported}, Skipped: ${data.skipped}`);
      fetchData();
    } catch (err) { console.error(err); }
    e.target.value = '';
  };

  const handleExport = async (selectedOnly = false, format = 'xlsx') => {
    try {
      const params = { format, _t: Date.now() };
      if (selectedOnly && selected.length > 0) params.ids = selected.join(',');
      if (!selectedOnly) {
        if (search) params.search = search;
        if (groupFilter) params.groupId = groupFilter;
        if (statusFilter) params.status = statusFilter;
        if (countryFilter) params.country = countryFilter;
        if (tagFilter) params.tag = tagFilter;
        if (sourceFilter) params.source = sourceFilter;
        if (sessionFilter) params.sessionId = sessionFilter;
      }
      const response = await API.get('/contacts/export', {
        params,
        responseType: 'blob'
      });
      const data = response.data;
      
      if (data.type && data.type.includes('application/json')) {
        const text = await data.text();
        const parsed = JSON.parse(text);
        throw new Error(parsed.message || 'Export failed');
      }
      
      if (data.size === 0) {
        throw new Error('No contacts to export');
      }

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const filename = `WhatsApp_Contacts_${stamp}.${format}`;
      const typedBlob = data.type ? data : new Blob([data], { type: response.headers?.['content-type'] || '' });
      const url = window.URL.createObjectURL(typedBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      const exportedCount = response.headers?.['x-export-count'];
      const countText = exportedCount !== undefined
        ? `${exportedCount} contact(s)${search && !selectedOnly ? ` matching "${search}"` : ''}`
        : (selectedOnly ? `${selected.length} selected contact(s)` : `${totalCount} contact(s)`);
      setExportMsg(`✅ Export downloaded — ${countText} saved as ${filename}`);
      setTimeout(() => setExportMsg(''), 6000);
    } catch (err) { 
      console.error(err);
      alert('Export failed: ' + (err.message || 'Unknown error'));
    }
  };

  const createGroup = async (e) => {
    e.preventDefault();
    try { await API.post('/contacts/groups', groupForm); setShowGroupModal(false); setGroupForm({ name: '', description: '' }); fetchData(); } catch (err) { console.error(err); }
  };

  const toggleSelect = (id) => {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const toggleSelectAll = () => {
    if (selected.length === contacts.length) {
      setSelected([]);
    } else {
      setSelected(contacts.map(c => c._id));
    }
  };

  const handleBulkDelete = async () => {
    if (!confirm(`Delete ${selected.length} selected contacts?`)) return;
    try {
      await API.post('/contacts/bulk-delete', { ids: selected });
      setSelected([]);
      fetchData();
    } catch (err) { console.error(err); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white">Contacts</h1>
          <p className="text-gray-400 text-xs sm:text-sm mt-1">Manage your contact list and groups{totalCount > 0 && <> · <span className="text-purple-300 font-medium">{totalCount.toLocaleString('en-IN')} total contacts</span></>}</p>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <div className="relative flex-1 sm:flex-none min-w-[140px] sm:min-w-0">
            <HiOutlineSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm" />
            <input className="input-field pl-9 py-2 w-full sm:w-48 text-sm" placeholder="Search..." value={searchInput} onChange={e => { setSearchInput(e.target.value); setPage(1); }} />
          </div>
          <label className="btn-primary px-3 sm:px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-medium flex items-center gap-1 sm:gap-2 cursor-pointer">
            <HiOutlineUpload size={14} /> <span className="hidden sm:inline">Import</span>
            <input type="file" accept=".csv,.xlsx" onChange={handleImport} className="hidden" />
          </label>
          <button onClick={() => handleExport(false)} className="px-3 sm:px-4 py-2 rounded-xl border border-white/10 text-gray-300 hover:bg-white/5 text-xs sm:text-sm flex items-center gap-1 sm:gap-2"><HiOutlineDownload size={14} /> <span className="hidden sm:inline">Export Excel</span><span className="sm:hidden">Excel</span></button>
          <button onClick={() => handleExport(false, 'csv')} className="btn-primary px-3 sm:px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-medium flex items-center gap-1 sm:gap-2"><HiOutlineDownload size={14} /> Export CSV</button>
          <button onClick={() => setShowGroupModal(true)} className="px-3 sm:px-4 py-2 rounded-xl border border-white/10 text-gray-300 hover:bg-white/5 text-xs sm:text-sm flex items-center gap-1 sm:gap-2"><FaTag size={14} /> <span className="hidden sm:inline">Groups</span></button>
          <button onClick={() => setShowModal(true)} className="btn-primary px-3 sm:px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-medium flex items-center gap-1 sm:gap-2"><HiOutlinePlus size={14} /> <span className="hidden sm:inline">Add</span></button>
        </div>
      </div>

      {exportMsg && (
        <div className="p-3 rounded-xl bg-green-500/10 border border-green-500/20 text-green-400 text-sm">{exportMsg}</div>
      )}

      <div className="glass-card p-3 sm:p-4 flex flex-wrap items-end gap-2 sm:gap-3">
        <div>
          <label className="block text-xs text-gray-400 mb-1">Group</label>
          <select className="input-field" value={groupFilter} onChange={e => { setGroupFilter(e.target.value); setPage(1); }}>
            <option value="">All Groups</option>
            {groups.map(g => <option key={g._id} value={g._id}>{g.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Status</label>
          <select className="input-field" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="active">Active (not opted out)</option>
            <option value="opted_out">Opted Out</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Country</label>
          <select className="input-field" value={countryFilter} onChange={e => { setCountryFilter(e.target.value); setPage(1); }}>
            <option value="">All Countries</option>
            <option value="91">India (+91)</option>
            <option value="971">UAE (+971)</option>
            <option value="1">USA/Canada (+1)</option>
            <option value="44">UK (+44)</option>
            <option value="61">Australia (+61)</option>
            <option value="65">Singapore (+65)</option>
            <option value="92">Pakistan (+92)</option>
            <option value="880">Bangladesh (+880)</option>
            <option value="977">Nepal (+977)</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Source</label>
          <select className="input-field" value={sourceFilter} onChange={e => { setSourceFilter(e.target.value); setPage(1); }}>
            <option value="">All Sources</option>
            <option value="manual">Manual</option>
            <option value="import">Import</option>
            <option value="scrape">Group Scrape</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">WhatsApp Session</label>
          <select className="input-field" value={sessionFilter} onChange={e => { setSessionFilter(e.target.value); setPage(1); }}>
            <option value="">Current Connected Session</option>
            <option value="__all__">All Sessions</option>
            {sessions.map(s => (
              <option key={s.sessionId || s._id} value={s.sessionId}>{s.name || 'Session'} ({s.phoneNumber || s.sessionId}){s.status === 'connected' ? ' — Connected' : ''}</option>
            ))}
            <option value="__none__">No Session (Manual/Import)</option>
          </select>
        </div>
        <div className="flex-1 min-w-[130px]">
          <label className="block text-xs text-gray-400 mb-1">Tag</label>
          <input className="input-field" placeholder="e.g. wedding" value={tagFilter} onChange={e => { setTagFilter(e.target.value); setPage(1); }} />
        </div>
        <button onClick={() => { setGroupFilter(''); setStatusFilter(''); setCountryFilter(''); setTagFilter(''); setSourceFilter(''); setSessionFilter(''); setSearchInput(''); setSearch(''); setPage(1); }} className="px-4 py-2 rounded-xl border border-white/10 text-gray-300 text-xs sm:text-sm">Clear Filters</button>
      </div>

      <div className="glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr className="table-header">
              <th className="p-4 text-left w-10">
                <input type="checkbox" checked={contacts.length > 0 && selected.length === contacts.length} onChange={toggleSelectAll} className="accent-purple-600" />
              </th>
              <th className="p-4 text-left">Name</th>
              <th className="p-4 text-left">Phone</th>
              <th className="p-4 text-left">Email</th>
              <th className="p-4 text-left">Groups</th>
              <th className="p-4 text-left">Added</th>
              <th className="p-4 text-left">Actions</th>
            </tr></thead>
            <tbody>
              {contacts.map((c, idx) => (
                <motion.tr key={c._id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.03 }} className="table-row">
                  <td className="p-4">
                    <input type="checkbox" checked={selected.includes(c._id)} onChange={() => toggleSelect(c._id)} className="accent-purple-600" />
                  </td>
                  <td className="p-4"><div className="flex items-center gap-3"><div className="w-8 h-8 rounded-full bg-purple-500/20 flex items-center justify-center text-purple-300 text-sm font-bold">{c.name?.charAt(0) || '?'}</div><span className="text-white">{c.name || 'Unknown'}</span>{c.isBlacklisted && <span className="badge badge-danger text-xs" title={c.blacklistReason || 'Opted out'}>Opted Out</span>}</div></td>
                  <td className="p-4 text-gray-300">{c.phone}</td>
                  <td className="p-4 text-gray-400 text-sm">{c.email || '-'}</td>
                  <td className="p-4"><div className="flex gap-1 flex-wrap">
                    {c.groups?.map(g => <span key={g._id} className="badge badge-purple text-xs">{g.name}</span>)}
                    {(!c.groups || c.groups.length === 0) && <span className="text-gray-500 text-xs">No groups</span>}
                  </div></td>
                  <td className="p-4 text-gray-400 text-sm">{new Date(c.createdAt).toLocaleDateString()}</td>
                  <td className="p-4"><div className="flex items-center gap-2">
                    <button onClick={() => handleToggleOptOut(c)} title={c.isBlacklisted ? 'This contact opted out. Click to allow messages again.' : 'Mark as opted-out (stop bulk messages to them)'} className={`px-2 py-1.5 rounded-lg text-xs font-medium ${c.isBlacklisted ? 'bg-green-500/10 text-green-400 hover:bg-green-500/20' : 'bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'}`}>{c.isBlacklisted ? 'Opt-in' : 'Opt-out'}</button>
                    <button onClick={() => handleDelete(c._id)} className="p-2 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20"><HiOutlineTrash size={16} /></button>
                  </div></td>
                </motion.tr>
              ))}
              {contacts.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-gray-500">No contacts found</td></tr>}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && <div className="flex items-center justify-center gap-2 p-4 border-t border-white/5">
          {Array.from({ length: totalPages }, (_, i) => (
            <button key={i} onClick={() => setPage(i + 1)} className={`w-8 h-8 rounded-lg text-sm ${page === i + 1 ? 'bg-purple-600 text-white' : 'text-gray-400 hover:bg-white/5'}`}>{i + 1}</button>
          ))}
        </div>}
      </div>

      {selected.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-gray-900 border border-white/10 rounded-2xl px-5 py-3 flex items-center gap-4 shadow-2xl backdrop-blur-xl">
          <span className="text-white text-sm">{selected.length} selected</span>
          <button onClick={() => handleExport(true)} className="px-4 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium transition-all">Export Selected</button>
          <button onClick={handleBulkDelete} className="px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition-all">Delete Selected</button>
          <button onClick={() => setSelected([])} className="text-gray-400 hover:text-white text-sm transition-all">Cancel</button>
        </div>
      )}

      <AnimatePresence>
        {showModal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setShowModal(false)}>
            <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} className="bg-[#1a1a2e] rounded-2xl p-6 w-full max-w-md border border-white/10" onClick={e => e.stopPropagation()}>
              <h2 className="text-xl font-bold text-white mb-4">Add Contact</h2>
              <form onSubmit={handleCreate} className="space-y-4">
                <div><label className="block text-sm font-medium text-gray-300 mb-2">Name</label><input className="input-field" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
                <div><label className="block text-sm font-medium text-gray-300 mb-2">Phone *</label><input className="input-field" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} required /></div>
                <div><label className="block text-sm font-medium text-gray-300 mb-2">Email</label><input className="input-field" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
                <div className="flex gap-3 justify-end pt-4">
                  <button type="button" onClick={() => setShowModal(false)} className="px-6 py-2 rounded-xl border border-white/10 text-gray-300">Cancel</button>
                  <button type="submit" className="btn-primary px-6 py-2 rounded-xl text-white">Save</button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}

        {showGroupModal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setShowGroupModal(false)}>
            <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} className="bg-[#1a1a2e] rounded-2xl p-6 w-full max-w-md border border-white/10" onClick={e => e.stopPropagation()}>
              <h2 className="text-xl font-bold text-white mb-4">Manage Groups</h2>
              <div className="space-y-2 mb-4">
                {groups.map(g => <div key={g._id} className="flex items-center justify-between p-3 rounded-lg bg-white/5"><span className="text-gray-300">{g.name} ({g.contactCount})</span></div>)}
              </div>
              <form onSubmit={createGroup} className="flex gap-2">
                <input className="input-field flex-1" placeholder="Group name" value={groupForm.name} onChange={e => setGroupForm({ ...groupForm, name: e.target.value })} required />
                <button type="submit" className="btn-primary px-4 py-2 rounded-xl text-white text-sm">Create</button>
              </form>
              <button onClick={() => setShowGroupModal(false)} className="mt-4 w-full px-6 py-2 rounded-xl border border-white/10 text-gray-300 hover:bg-white/5">Close</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
