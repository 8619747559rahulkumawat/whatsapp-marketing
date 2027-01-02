import { useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import { HiOutlineUsers, HiOutlinePlus, HiOutlineTrash, HiOutlineEye, HiOutlineXCircle } from 'react-icons/hi';

export default function Segments() {
  const [segments, setSegments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', search: '', tag: '', status: '', country: '' });
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fetchSegments = useCallback(async () => {
    try {
      const { data } = await API.get('/segments');
      if (data.success) setSegments(data.segments);
    } catch { console.error('Failed to load segments'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchSegments(); }, [fetchSegments]);

  const createSegment = async (e) => {
    e.preventDefault();
    setError(''); setNotice('');
    const filters = {};
    if (form.search.trim()) filters.search = form.search.trim();
    if (form.tag.trim()) filters.tag = form.tag.trim();
    if (form.status) filters.status = form.status;
    if (form.country.trim()) filters.country = form.country.trim();
    try {
      const { data } = await API.post('/segments', { name: form.name, description: form.description, filters });
      if (data.success) {
        setNotice(`Segment "${data.segment.name}" created with ${data.segment.contactCount} matching contacts`);
        setForm({ name: '', description: '', search: '', tag: '', status: '', country: '' });
        setShowForm(false);
        fetchSegments();
      } else setError(data.message || 'Failed to create segment');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  const resolveSegment = async (seg) => {
    setError(''); setPreview(null);
    try {
      const { data } = await API.get(`/segments/${seg._id}/resolve?limit=50`);
      if (data.success) setPreview({ segment: seg, count: data.count, contacts: data.contacts });
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  const removeSegment = async (seg) => {
    if (!window.confirm(`Delete segment "${seg.name}"?`)) return;
    try {
      const { data } = await API.delete(`/segments/${seg._id}`);
      if (data.success) { setNotice('Segment deleted'); fetchSegments(); }
      else setError(data.message || 'Failed to delete');
    } catch (err) { setError(err.response?.data?.message || err.message); }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2"><HiOutlineUsers /> Saved Segments</h1>
          <p className="text-gray-400 text-sm mt-1">Named contact filters reused across campaigns and bulk sends</p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium transition-colors flex items-center gap-2"
        >
          <HiOutlinePlus /> New Segment
        </button>
      </div>

      {notice && <div className="p-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-300 text-sm">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm">{error}</div>}

      {showForm && (
        <form onSubmit={createSegment} className="glass-card p-4 sm:p-6 space-y-4">
          <h3 className="text-white font-semibold">New Segment</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-gray-400 text-sm mb-1">Segment name *</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Description</label>
              <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Search (name/phone)</label>
              <input value={form.search} onChange={(e) => setForm({ ...form, search: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Tag</label>
              <input value={form.tag} onChange={(e) => setForm({ ...form, tag: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Status</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500">
                <option value="">Any</option>
                <option value="active">Active</option>
                <option value="opted_out">Opted out</option>
              </select>
            </div>
            <div>
              <label className="block text-gray-400 text-sm mb-1">Country code (digits)</label>
              <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} placeholder="91"
                className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white focus:outline-none focus:border-purple-500" />
            </div>
          </div>
          <div className="flex gap-3">
            <button type="submit" className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium transition-colors">Create Segment</button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10">Cancel</button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500" /></div>
      ) : segments.length === 0 ? (
        <div className="glass-card p-12 text-center text-gray-400">No segments yet. Create one to reuse contact filters.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {segments.map((seg) => (
            <div key={seg._id} className="glass-card p-4 sm:p-5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-white font-semibold">{seg.name}</h3>
                  <p className="text-gray-400 text-sm mt-1">{seg.description || 'No description'}</p>
                  <p className="text-purple-400 text-sm mt-2">{seg.contactCount} contacts</p>
                </div>
                <button onClick={() => removeSegment(seg)} className="text-red-400 hover:text-red-300 p-1" title="Delete">
                  <HiOutlineTrash />
                </button>
              </div>
              <div className="flex gap-2 mt-4">
                <button onClick={() => resolveSegment(seg)}
                  className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-200 text-sm hover:bg-white/10 flex items-center gap-1">
                  <HiOutlineEye /> Preview
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {preview && (
        <div className="glass-card p-4 sm:p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-white font-semibold">Preview: {preview.segment.name} ({preview.count} shown)</h3>
            <button onClick={() => setPreview(null)} className="text-gray-400 hover:text-white"><HiOutlineXCircle /></button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="table-header">
                  <th className="p-2 text-left">Name</th>
                  <th className="p-2 text-left">Phone</th>
                </tr>
              </thead>
              <tbody>
                {preview.contacts.map((c) => (
                  <tr key={c._id} className="table-row">
                    <td className="p-2 text-gray-300">{c.name || 'Unknown'}</td>
                    <td className="p-2 text-gray-400">{c.phone}</td>
                  </tr>
                ))}
                {preview.contacts.length === 0 && <tr><td colSpan={2} className="p-6 text-center text-gray-500">No contacts match this segment</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
