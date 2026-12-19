import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { Download, Clock, CheckCircle2, AlertCircle, RefreshCw, Package, Smartphone, ArrowLeft, KeyRound, Loader2, CreditCard } from 'lucide-react';
import toast from 'react-hot-toast';

const statusInfo = (build) => {
  if (build.status === 'completed') return { label: 'READY', cls: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30', icon: <CheckCircle2 size={12} /> };
  if (build.status === 'failed') return { label: 'FAILED', cls: 'bg-red-500/10 text-red-400 border border-red-500/30', icon: <AlertCircle size={12} /> };
  if (build.status === 'building') return { label: 'COMPILING', cls: 'bg-sky-500/10 text-sky-400 border border-sky-500/30', icon: <Loader2 size={12} className="animate-spin" /> };
  if (build.payment_status !== 'paid') return { label: 'AWAITING PAYMENT', cls: 'bg-orange-500/10 text-orange-400 border border-orange-500/30', icon: <CreditCard size={12} /> };
  return { label: 'IN QUEUE', cls: 'bg-amber-500/10 text-amber-400 border border-amber-500/30', icon: <Clock size={12} /> };
};

export default function MyAppBuilds({ user, onBackToBuilder }) {
  const [builds, setBuilds] = useState([]);
  const [loading, setLoading] = useState(true);
  const timer = useRef(null);

  const fetchBuilds = async (silent = false) => {
    if (!user) return;
    if (!silent) setLoading(true);
    try {
      const { data, error } = await supabase
        .from('builds')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setBuilds(data || []);
    } catch (error) {
      if (!silent) toast.error(`Error fetching builds: ${error.message}`);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuilds();
  }, [user]);

  // Jab tak koi build queue/compiling mein hai, har 15 second mein khud refresh
  useEffect(() => {
    clearInterval(timer.current);
    const active = builds.some((b) => b.status === 'pending' || b.status === 'building');
    if (active) {
      timer.current = setInterval(() => fetchBuilds(true), 15000);
    }
    return () => clearInterval(timer.current);
  }, [builds]);

  if (!user) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6">
        <Smartphone size={48} className="text-slate-600 mb-4" />
        <h2 className="text-xl font-bold text-white mb-2">Please Sign In</h2>
        <p className="text-xs text-slate-400 max-w-sm mb-4">
          You need to be logged in to view your requested app builds and download links.
        </p>
        <button
          onClick={onBackToBuilder}
          className="bg-slate-900 border border-slate-800 text-indigo-400 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2"
        >
          <ArrowLeft size={14} /> Back to Builder
        </button>
      </div>
    );
  }

  const dlBtn = 'bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition shadow-lg shadow-indigo-600/20';

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-8">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={onBackToBuilder}
            className="bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 p-2.5 rounded-xl transition"
            title="Back to Builder"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-white flex items-center gap-2">
              <Package className="text-indigo-400" size={22} /> My App Builds
            </h1>
            <p className="text-xs text-slate-400">Track status and download your compiled APK & AAB files.</p>
          </div>
        </div>

        <button
          onClick={() => fetchBuilds()}
          className="bg-slate-900 border border-slate-800 text-slate-300 hover:text-white px-3 py-2 rounded-xl text-xs flex items-center gap-2 transition"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {loading ? (
        <div className="text-center py-16 text-slate-500 text-sm">Loading your builds...</div>
      ) : builds.length === 0 ? (
        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-10 text-center">
          <p className="text-slate-400 text-sm mb-4">No app builds requested yet.</p>
          <button
            onClick={onBackToBuilder}
            className="bg-indigo-600 text-white font-bold px-5 py-2.5 rounded-xl text-xs inline-flex items-center gap-2"
          >
            <Smartphone size={14} /> Create Your First App Now
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {builds.map((build) => {
            const st = statusInfo(build);
            const apk = build.apk_download_url || (build.build_type !== 'aab' ? build.download_url : null);
            const aab = build.aab_download_url;
            return (
              <div key={build.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 relative flex flex-col justify-between shadow-xl">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold text-indigo-400 uppercase tracking-wider font-mono bg-indigo-500/10 px-2.5 py-1 rounded-md border border-indigo-500/20">
                      {(build.build_type || 'apk').toUpperCase()}
                    </span>
                    <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full flex items-center gap-1 ${st.cls}`}>
                      {st.icon}
                      {st.label}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-white mb-1">{build.app_name}</h3>
                  <p className="text-xs text-slate-400 font-mono mb-2 truncate">{build.website_url}</p>
                  <p className="text-[11px] text-slate-500 font-mono">Package: {build.package_name}</p>

                  {build.error_message && (
                    <p className={`mt-3 text-[11px] rounded-lg px-3 py-2 border ${build.status === 'failed' ? 'text-red-300 bg-red-500/10 border-red-500/20' : 'text-amber-300 bg-amber-500/10 border-amber-500/20'}`}>
                      {build.error_message}
                    </p>
                  )}

                  {build.keystore_url && (
                    <div className="mt-3 text-[11px] text-slate-300 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2">
                      <p className="flex items-center gap-1.5 font-bold text-amber-400 mb-1"><KeyRound size={12} /> Signing key (keep it safe!)</p>
                      <p className="font-mono break-all">Alias: {build.keystore_alias}</p>
                      <p className="font-mono break-all">Password: {build.keystore_password}</p>
                      <a href={build.keystore_url} target="_blank" rel="noreferrer" className="text-indigo-400 underline">Download keystore (.jks)</a>
                    </div>
                  )}
                </div>

                <div className="mt-6 pt-4 border-t border-slate-800 flex items-center justify-between text-xs gap-2 flex-wrap">
                  <span className="text-[10px] text-slate-500">{new Date(build.created_at).toLocaleDateString()}</span>

                  {build.status === 'completed' && (apk || aab || build.download_url) ? (
                    <div className="flex gap-2 flex-wrap">
                      {apk && (
                        <a href={apk} target="_blank" rel="noreferrer" className={dlBtn}>
                          <Download size={13} /> APK
                        </a>
                      )}
                      {aab && (
                        <a href={aab} target="_blank" rel="noreferrer" className={dlBtn}>
                          <Download size={13} /> AAB
                        </a>
                      )}
                      {!apk && !aab && build.download_url && (
                        <a href={build.download_url} target="_blank" rel="noreferrer" className={dlBtn}>
                          <Download size={13} /> Download
                        </a>
                      )}
                    </div>
                  ) : build.status === 'failed' ? (
                    <span className="text-red-400/90 text-[11px] italic">Build failed - please create a new one</span>
                  ) : build.status === 'building' ? (
                    <span className="text-sky-400/90 text-[11px] italic bg-sky-500/10 px-2 py-1 rounded border border-sky-500/20">
                      Compiling your app... (2-4 min)
                    </span>
                  ) : build.payment_status !== 'paid' ? (
                    <span className="text-orange-400/90 text-[11px] italic bg-orange-500/10 px-2 py-1 rounded border border-orange-500/20">
                      Waiting for payment confirmation
                    </span>
                  ) : (
                    <span className="text-amber-400/90 text-[11px] italic bg-amber-500/10 px-2 py-1 rounded border border-amber-500/20">
                      In queue - starts automatically
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
