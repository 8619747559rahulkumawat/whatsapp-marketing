import { useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import {
  HiOutlineDownload, HiOutlinePlus, HiOutlineSearch, HiOutlineTrash,
  HiOutlineShieldCheck, HiOutlineRefresh, HiOutlineSparkles, HiOutlineX,
} from 'react-icons/hi';

const STATUSES = ['new', 'contacted', 'interested', 'converted', 'lost'];
const VERIFICATIONS = ['verified', 'unverified', 'unavailable'];
const BANDS = ['', 'high', 'medium', 'low'];
const COMMON_SERVICES = [
  'Website Development', 'Website Redesign', 'Logo & Branding',
  'Google Business Profile Setup', 'SEO & Google Ads', 'Social Media Marketing',
  'Instagram/Facebook Ads', 'WhatsApp Marketing', 'B2B Digital Marketing',
];

const bandBadge = (band, score) => {
  const base = 'px-2 py-0.5 rounded-full text-[11px] font-semibold';
  if (band === 'high') return <span className={`${base} bg-emerald-500/15 text-emerald-300`}>{score} · High</span>;
  if (band === 'medium') return <span className={`${base} bg-amber-500/15 text-amber-300`}>{score} · Medium</span>;
  return <span className={`${base} bg-white/10 text-gray-300`}>{score} · Low</span>;
};

export default function BusinessGrowth() {
  const [leads, setLeads] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [msg, setMsg] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [bandFilter, setBandFilter] = useState('');
  const [verifFilter, setVerifFilter] = useState('');
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [selected, setSelected] = useState(null);
  const [team, setTeam] = useState([]);
  const [pitchService, setPitchService] = useState('');
  const [pitch, setPitch] = useState('');
  const [pitchLoading, setPitchLoading] = useState(false);
  const [serviceStatus, setServiceStatus] = useState(null);
  const [discoverMsg, setDiscoverMsg] = useState('');

  const emptyForm = { businessName: '', category: '', phone: '', email: '', website: '', city: '', state: '', country: 'India', address: '', sourceUrl: '' };
  const [form, setForm] = useState(emptyForm);

  const showMsg = (t) => { setMsg(t); setTimeout(() => setMsg(''), 8000); };

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 450);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchAll = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search) params.set('search', search);
      if (statusFilter) params.set('status', statusFilter);
      if (bandFilter) params.set('scoreBand', bandFilter);
      if (verifFilter) params.set('verificationStatus', verifFilter);
      const [listRes, statsRes] = await Promise.all([
        API.get(`/business-growth/leads?${params.toString()}`),
        API.get('/business-growth/stats'),
      ]);
      if (listRes.data.success) {
        setLeads(listRes.data.leads || []);
        setPages(listRes.data.pages || 1);
      }
      if (statsRes.data.success) setStats(statsRes.data.stats);
      setAccessDenied(false);
    } catch (err) {
      if (err.response?.status === 403) setAccessDenied(true);
      else showMsg('Failed to load leads: ' + (err.response?.data?.message || err.message));
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, bandFilter, verifFilter]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  useEffect(() => {
    API.get('/team?limit=100').then(r => {
      const members = r.data.members || r.data.team || r.data.users || [];
      setTeam(Array.isArray(members) ? members : []);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    API.get('/business-growth/discover-status').then(r => {
      if (r.data.success) setServiceStatus(r.data.status);
    }).catch(() => {});
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const r = await API.post('/business-growth/leads', form);
      if (r.data.success) {
        showMsg(`✅ Lead added with score ${r.data.lead.score} (${r.data.lead.scoreBand})`);
        setShowAdd(false);
        setForm(emptyForm);
        fetchAll();
      }
    } catch (err) {
      const d = err.response?.data;
      showMsg(`❌ ${d?.message || 'Failed to add lead'}${d?.existingId ? ' (duplicate)' : ''}`);
    }
  };

  const handleDiscover = async () => {
    if (discoverQuery.trim().length < 3) { setDiscoverMsg('Pehle kuch likho, jaise "manufacturers in Jaipur".'); return; }
    setDiscovering(true);
    setDiscoverMsg('');
    try {
      const r = await API.post('/business-growth/discover', { query: discoverQuery.trim(), maxResults: 10 });
      if (r.data.success) {
        if (r.data.totalFound === 0) {
          setDiscoverMsg('Is search pe koi business nahi mila. Dusra query try karo, jaise "restaurants in Jaipur" ya "textile manufacturers Rajasthan".');
        } else if (r.data.added === 0) {
          setDiscoverMsg(`✅ ${r.data.totalFound} business mile, lekin sab pehle se saved (duplicate) the — neeche list me dikhenge.`);
        } else {
          setDiscoverMsg(`✅ ${r.data.totalFound} business mile — ${r.data.added} naye lead(s) add ho gaye, ${r.data.skippedDuplicates} duplicate skip. Neeche list dekho.`);
        }
        fetchAll();
      }
    } catch (err) {
      setDiscoverMsg(`❌ ${err.response?.data?.message || 'Discovery failed'} — upar status badge bhi check karo.`);
    } finally {
      setDiscovering(false);
    }
  };

  const handleExport = async (format) => {
    try {
      const response = await API.get('/business-growth/leads/export', { params: { format }, responseType: 'blob', timeout: 60000 });
      const data = response.data;
      if (data.type && data.type.includes('application/json')) {
        const parsed = JSON.parse(await data.text());
        throw new Error(parsed.message || 'Export failed');
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const filename = `business-leads-${stamp}.${format}`;
      const url = window.URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      window.URL.revokeObjectURL(url);
      showMsg(`✅ Export downloaded as ${filename}`);
    } catch (err) {
      showMsg('Export failed: ' + (err.response?.data?.message || err.message));
    }
  };

  const openLead = async (lead) => {
    try {
      const r = await API.get(`/business-growth/leads/${lead._id}`);
      if (r.data.success) {
        setSelected(r.data.lead);
        setPitchService((r.data.lead.servicesSuggested || [])[0] || COMMON_SERVICES[0]);
        setPitch('');
      }
    } catch (err) {
      showMsg('Failed to open lead: ' + (err.response?.data?.message || err.message));
    }
  };

  const saveLead = async () => {
    if (!selected) return;
    try {
      const member = team.find(m => String(m._id || m.userId || m.id) === String(selected.assignedTo || ''));
      const payload = { ...selected };
      if (member) payload.assignedName = member.name || member.user?.name || payload.assignedName || '';
      const r = await API.put(`/business-growth/leads/${selected._id}`, payload);
      if (r.data.success) {
        showMsg('✅ Lead saved');
        setSelected(r.data.lead);
        fetchAll();
      }
    } catch (err) {
      showMsg('Save failed: ' + (err.response?.data?.message || err.message));
    }
  };

  const deleteLead = async () => {
    if (!selected || !confirm('Delete this lead? This cannot be undone.')) return;
    try {
      await API.delete(`/business-growth/leads/${selected._id}`);
      showMsg('Lead deleted');
      setSelected(null);
      fetchAll();
    } catch (err) {
      showMsg('Delete failed: ' + (err.response?.data?.message || err.message));
    }
  };

  const generatePitch = async () => {
    if (!selected) return;
    setPitchLoading(true);
    try {
      const r = await API.post(`/business-growth/leads/${selected._id}/pitch`, { service: pitchService }, { timeout: 60000 });
      if (r.data.success) setPitch(r.data.pitch);
    } catch (err) {
      showMsg(`❌ ${err.response?.data?.message || 'Pitch generation failed'}`);
    } finally {
      setPitchLoading(false);
    }
  };

  if (accessDenied) {
    return (
      <div className="glass-card p-8 text-center space-y-3">
        <HiOutlineShieldCheck size={36} className="mx-auto text-emerald-400" />
        <h2 className="text-lg font-bold text-white">Private Area — Access Restricted</h2>
        <p className="text-gray-400 text-sm max-w-md mx-auto">
          Business Growth Engine sirf Super Admin, ya explicitly authorized Admin ke liye hai.
          Agar tum authorized admin ho, to Super Admin se access enable karwao.
        </p>
      </div>
    );
  }

  const statCards = stats ? [
    ['Total Leads', stats.total], ['New', stats.newLeads], ['High Potential', stats.highPotential],
    ['Verified', stats.verified], ['Contacted', stats.contacted], ['Interested', stats.interested], ['Converted', stats.converted],
  ] : [];

  const serviceOptions = [...new Set([...(selected?.servicesSuggested || []), ...COMMON_SERVICES])];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            Business Growth <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-semibold">PRIVATE</span>
          </h1>
          <p className="text-gray-400 text-xs sm:text-sm mt-1">Sirf tumhare business ke liye lead discovery — verified public data only, koi auto-contact nahi.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => handleExport('csv')} className="px-3 sm:px-4 py-2 rounded-xl border border-white/10 text-gray-300 hover:bg-white/5 text-xs sm:text-sm flex items-center gap-1.5"><HiOutlineDownload size={14} /> CSV</button>
          <button onClick={() => handleExport('xlsx')} className="px-3 sm:px-4 py-2 rounded-xl border border-white/10 text-gray-300 hover:bg-white/5 text-xs sm:text-sm flex items-center gap-1.5"><HiOutlineDownload size={14} /> Excel</button>
          <button onClick={() => setShowAdd(true)} className="btn-primary px-3 sm:px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-medium flex items-center gap-1.5"><HiOutlinePlus size={14} /> Add Lead</button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-sm text-gray-200">{msg}</div>}

      {statCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {statCards.map(([label, value]) => (
            <div key={label} className="glass-card p-3 text-center">
              <div className="text-lg font-bold text-white">{value}</div>
              <div className="text-[11px] text-gray-400">{label}</div>
            </div>
          ))}
        </div>
      )}

      <div className="glass-card p-4 space-y-2">
        <div className="text-sm font-semibold text-white">Discover businesses (Google Places)</div>
        <p className="text-xs text-gray-400">Example: “manufacturers in Jaipur”, “restaurants in Ajmer with no website”. Sirf publicly listed data save hoga; duplicate apne aap skip honge. Live search ke liye Render me <code className="text-gray-200">GOOGLE_PLACES_API_KEY</code> set hona chahiye.</p>
        <div className="flex flex-col sm:flex-row gap-2">
          <input className="input-field flex-1 py-2 text-sm" placeholder='Type: "manufacturers in Rajasthan"' value={discoverQuery} onChange={e => setDiscoverQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleDiscover()} />
          <button onClick={handleDiscover} disabled={discovering} className="btn-primary px-4 py-2 rounded-xl text-white text-sm font-medium disabled:opacity-50 flex items-center justify-center gap-1.5">
            {discovering ? <HiOutlineRefresh size={14} className="animate-spin" /> : <HiOutlineSearch size={14} />} {discovering ? 'Searching…' : 'Find Businesses'}
          </button>
        </div>
        <div className="flex flex-wrap gap-2 text-[11px] font-medium">
          <span className={`px-2.5 py-1 rounded-full ${serviceStatus?.placesConfigured ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>
            Google Places: {serviceStatus === null ? 'checking…' : serviceStatus.placesConfigured ? 'Connected ✅' : 'Key not set ❌ — Render me GOOGLE_PLACES_API_KEY daalo'}
          </span>
          <span className={`px-2.5 py-1 rounded-full ${serviceStatus?.aiConfigured ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-gray-400'}`}>
            AI Pitch: {serviceStatus === null ? 'checking…' : serviceStatus.aiConfigured ? 'Connected ✅' : 'Not set (GEMINI_API_KEY daalo)'}
          </span>
        </div>
        {discoverMsg && (
          <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-sm text-gray-200">{discoverMsg}</div>
        )}
      </div>

      <div className="glass-card p-3 sm:p-4 flex flex-wrap items-end gap-2 sm:gap-3">
        <div className="relative flex-1 min-w-[160px]">
          <HiOutlineSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm" />
          <input className="input-field pl-9 py-2 w-full text-sm" placeholder="Search name, category, phone, city…" value={searchInput} onChange={e => setSearchInput(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Status</label>
          <select className="input-field py-2 text-sm" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="">All Status</option>
            {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Score</label>
          <select className="input-field py-2 text-sm" value={bandFilter} onChange={e => { setBandFilter(e.target.value); setPage(1); }}>
            <option value="">All Scores</option>
            {BANDS.filter(Boolean).map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">Verification</label>
          <select className="input-field py-2 text-sm" value={verifFilter} onChange={e => { setVerifFilter(e.target.value); setPage(1); }}>
            <option value="">All</option>
            {VERIFICATIONS.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
      </div>

      <div className="glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-400 border-b border-white/10">
                <th className="px-4 py-3 font-medium">Business</th>
                <th className="px-4 py-3 font-medium">Contact (public)</th>
                <th className="px-4 py-3 font-medium">Location</th>
                <th className="px-4 py-3 font-medium">Score</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Verification</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="7" className="px-4 py-8 text-center text-gray-400">Loading leads…</td></tr>
              ) : leads.length === 0 ? (
                <tr><td colSpan="7" className="px-4 py-8 text-center text-gray-400">No leads yet. Upar se business discover karo ya “Add Lead” dabao.</td></tr>
              ) : leads.map(l => (
                <tr key={l._id} className="border-b border-white/5 hover:bg-white/5 cursor-pointer" onClick={() => openLead(l)}>
                  <td className="px-4 py-3">
                    <div className="text-white font-medium">{l.businessName}</div>
                    <div className="text-xs text-gray-400">{l.category || '—'} · {l.source}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-300">
                    <div>{l.phone || '—'}</div>
                    <div className="text-xs text-gray-500">{l.website ? <span className="text-emerald-400">website</span> : <span className="text-amber-300">no website</span>}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-300">{[l.city, l.state].filter(Boolean).join(', ') || '—'}</td>
                  <td className="px-4 py-3">{bandBadge(l.scoreBand, l.score)}</td>
                  <td className="px-4 py-3 text-gray-300 capitalize">{l.status}</td>
                  <td className="px-4 py-3 text-gray-300 capitalize">{l.verificationStatus}</td>
                  <td className="px-4 py-3 text-right text-purple-300 text-xs font-medium">Open →</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-3 py-1.5 rounded-lg border border-white/10 text-xs text-gray-300 disabled:opacity-40">Prev</button>
          <span className="text-xs text-gray-400">Page {page} / {pages}</span>
          <button disabled={page >= pages} onClick={() => setPage(p => p + 1)} className="px-3 py-1.5 rounded-lg border border-white/10 text-xs text-gray-300 disabled:opacity-40">Next</button>
        </div>
      </div>

      {showAdd && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4" onClick={() => setShowAdd(false)}>
          <form className="glass-card w-full max-w-lg p-5 space-y-3 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} onSubmit={handleCreate}>
            <div className="flex items-center justify-between">
              <h3 className="text-white font-bold">Add Business Lead</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="text-gray-400 hover:text-white"><HiOutlineX size={18} /></button>
            </div>
            <p className="text-xs text-gray-400">Sirf publicly available / tumhare paas maujood sahi jankari daalo. Jo field na ho wo khaali chhod do — kuch bhi invent mat karo.</p>
            {[
              ['businessName', 'Business Name *'], ['category', 'Category (e.g. Manufacturer)'], ['phone', 'Phone (public)'],
              ['email', 'Email (public)'], ['website', 'Website URL'], ['city', 'City'], ['state', 'State'],
              ['country', 'Country'], ['address', 'Address'], ['sourceUrl', 'Source URL (proof)'],
            ].map(([key, label]) => (
              <div key={key}>
                <label className="block text-xs text-gray-400 mb-1">{label}</label>
                <input className="input-field w-full py-2 text-sm" value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} required={key === 'businessName'} />
              </div>
            ))}
            <button type="submit" className="btn-primary w-full py-2.5 rounded-xl text-white text-sm font-medium">Add Lead</button>
          </form>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4" onClick={() => setSelected(null)}>
          <div className="glass-card w-full max-w-2xl p-5 space-y-4 max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-white font-bold text-lg">{selected.businessName}</h3>
                <p className="text-xs text-gray-400">{selected.category || '—'} · {[selected.city, selected.state].filter(Boolean).join(', ')} · source: {selected.source}</p>
              </div>
              <div className="flex items-center gap-2">
                {bandBadge(selected.scoreBand, selected.score)}
                <button onClick={() => setSelected(null)} className="text-gray-400 hover:text-white"><HiOutlineX size={18} /></button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm text-gray-300">
              <div>Phone: <span className="text-white">{selected.phone || '—'}</span></div>
              <div>Email: <span className="text-white">{selected.email || '—'}</span></div>
              <div>Website: {selected.website ? <a className="text-emerald-300 underline" href={selected.website} target="_blank" rel="noreferrer">{selected.website}</a> : <span className="text-amber-300">none found</span>}</div>
              <div>Address: <span className="text-white">{selected.address || '—'}</span></div>
              <div>Verification: <span className="text-white capitalize">{selected.verificationStatus}</span></div>
              <div>Discovered: <span className="text-white">{selected.discoveryDate ? new Date(selected.discoveryDate).toLocaleDateString('en-IN') : '—'}</span></div>
              {selected.sourceUrl && <div className="sm:col-span-2">Source: <a className="text-purple-300 underline" href={selected.sourceUrl} target="_blank" rel="noreferrer">{selected.sourceUrl}</a></div>}
            </div>

            {(selected.opportunityFlags || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selected.opportunityFlags.map(f => <span key={f} className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[11px] font-medium">{f}</span>)}
                {(selected.servicesSuggested || []).map(s => <span key={s} className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 text-[11px] font-medium">{s}</span>)}
              </div>
            )}

            {(selected.scoreReasons || []).length > 0 && (
              <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                <div className="text-xs font-semibold text-gray-300 mb-1">Score kyun mila ({selected.score})?</div>
                <ul className="text-xs text-gray-400 list-disc pl-4 space-y-0.5">
                  {selected.scoreReasons.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-gray-400 mb-1">Status</label>
                <select className="input-field w-full py-2 text-sm" value={selected.status} onChange={e => setSelected({ ...selected, status: e.target.value })}>
                  {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Verification</label>
                <select className="input-field w-full py-2 text-sm" value={selected.verificationStatus} onChange={e => setSelected({ ...selected, verificationStatus: e.target.value })}>
                  {VERIFICATIONS.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Follow-up date</label>
                <input type="date" className="input-field w-full py-2 text-sm" value={selected.followUpDate ? new Date(selected.followUpDate).toISOString().slice(0, 10) : ''} onChange={e => setSelected({ ...selected, followUpDate: e.target.value || null })} />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Assign to</label>
                <select className="input-field w-full py-2 text-sm" value={selected.assignedTo || ''} onChange={e => setSelected({ ...selected, assignedTo: e.target.value || null })}>
                  <option value="">Unassigned</option>
                  {team.map(m => {
                    const id = m._id || m.userId || m.id;
                    const nm = m.name || m.user?.name || m.email || 'Member';
                    return <option key={id} value={id}>{nm}</option>;
                  })}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1">Notes</label>
              <textarea className="input-field w-full py-2 text-sm" rows="3" value={selected.notes || ''} onChange={e => setSelected({ ...selected, notes: e.target.value })} placeholder="Call notes, requirements, next steps…" />
            </div>

            <div className="flex gap-2">
              <button onClick={saveLead} className="btn-primary px-4 py-2 rounded-xl text-white text-sm font-medium">Save Lead</button>
              <button onClick={deleteLead} className="px-3 py-2 rounded-xl border border-red-500/30 text-red-300 hover:bg-red-500/10 text-sm flex items-center gap-1.5"><HiOutlineTrash size={14} /> Delete</button>
            </div>

            <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white"><HiOutlineSparkles className="text-purple-300" /> AI Sales Assistant</div>
              <p className="text-xs text-gray-400">Draft taiyaar hoga — <span className="text-gray-200">auto-send kabhi nahi hota</span>. Review karke khud bhejna.</p>
              <div className="flex flex-col sm:flex-row gap-2">
                <select className="input-field py-2 text-sm flex-1" value={pitchService} onChange={e => setPitchService(e.target.value)}>
                  {serviceOptions.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <button onClick={generatePitch} disabled={pitchLoading} className="btn-primary px-4 py-2 rounded-xl text-white text-sm font-medium disabled:opacity-50">
                  {pitchLoading ? 'Writing…' : 'Generate Pitch'}
                </button>
              </div>
              {pitch && (
                <div className="space-y-2">
                  <textarea className="input-field w-full py-2 text-sm" rows="6" value={pitch} readOnly />
                  <button onClick={() => { navigator.clipboard?.writeText(pitch); showMsg('Pitch copied'); }} className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-gray-200 hover:bg-white/5">Copy Pitch</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
