import React, { useState, useRef } from 'react';
import { supabase } from '../lib/supabaseClient';
import { Smartphone, Upload, Lock, Sparkles, Loader2, Image as ImageIcon, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';

export default function WebToAppConverter({ user, onOpenAuth }) {
  // Form State
  const [appName, setAppName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  
  // File Upload / Previews
  const [iconFile, setIconFile] = useState(null);
  const [iconPreview, setIconPreview] = useState('/default-icon.png');
  
  const [splashFile, setSplashFile] = useState(null);
  const [splashPreview, setSplashPreview] = useState('/default-splash.png');

  // Advanced Options
  const [packageName, setPackageName] = useState('com.webtoapp.app');
  const [versionCode, setVersionCode] = useState('1');
  const [versionName, setVersionName] = useState('1.0.0');

  // Plan Selection
  const [selectedPlan, setSelectedPlan] = useState('free');
  const [loading, setLoading] = useState(false);

  const iconInputRef = useRef(null);
  const splashInputRef = useRef(null);

  const plans = [
    {
      id: 'free',
      name: 'Free Single Build',
      price: 0,
      buildType: 'apk',
      desc: '1 APK, Default Assets & Package'
    },
    {
      id: 'aab',
      name: 'Play Store AAB',
      price: 3,
      buildType: 'aab',
      desc: '1 AAB File + Custom Icon + Custom Splash'
    },
    {
      id: 'custom',
      name: 'Custom Package',
      price: 8,
      buildType: 'apk',
      desc: 'Custom Icon + Splash + Custom Package Name',
      badge: 'POPULAR'
    },
    {
      id: 'pro',
      name: 'Pro Bundle',
      price: 15,
      buildType: 'both',
      desc: 'APK + AAB + Full Assets + Versioning + No Ads + VIP Support'
    }
  ];

  const activePlan = plans.find(p => p.id === selectedPlan);

  // Exact Feature Permissions based on Plan
  const isIconAllowed = selectedPlan !== 'free'; // Allowed in $3, $8, $15
  const isSplashAllowed = selectedPlan !== 'free'; // Allowed in $3, $8, $15
  const isPackageAllowed = selectedPlan === 'custom' || selectedPlan === 'pro'; // Allowed in $8, $15
  const isVersionAllowed = selectedPlan === 'pro'; // Allowed ONLY in $15

  // Upload Handlers
  const handleIconChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setIconFile(file);
      setIconPreview(URL.createObjectURL(file));
      toast.success("Custom App Icon uploaded!");
    }
  };

  const handleSplashChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setSplashFile(file);
      setSplashPreview(URL.createObjectURL(file));
      toast.success("Custom Splash Screen uploaded!");
    }
  };

  const uploadImageToStorage = async (file, path) => {
    if (!file) return null;
    const fileExt = file.name.split('.').pop();
    const fileName = `${path}_${Date.now()}.${fileExt}`;
    const { error } = await supabase.storage
      .from('app-assets')
      .upload(fileName, file);

    if (error) throw error;

    const { data: publicUrlData } = supabase.storage
      .from('app-assets')
      .getPublicUrl(fileName);

    return publicUrlData.publicUrl;
  };

  const handleStartBuild = async (e) => {
    e.preventDefault();

    if (!user) {
      toast.error("Please sign in to start build!");
      if (onOpenAuth) onOpenAuth();
      return;
    }

    if (!appName || !websiteUrl) {
      toast.error("Please enter App Name and Website URL!");
      return;
    }

    let finalUrl = websiteUrl.trim();
    if (!/^https?:\/\//i.test(finalUrl)) finalUrl = 'https://' + finalUrl;
    if (!/^https:\/\//i.test(finalUrl)) {
      toast.error("Website URL must start with https://");
      return;
    }

    setLoading(true);

    try {
      let finalIconUrl = null;
      let finalSplashUrl = null;

      if (isIconAllowed && iconFile) {
        finalIconUrl = await uploadImageToStorage(iconFile, 'icons');
      }

      if (isSplashAllowed && splashFile) {
        finalSplashUrl = await uploadImageToStorage(splashFile, 'splash');
      }

      const isFree = activePlan.price === 0;

      const { data: buildData, error: dbError } = await supabase
        .from('builds')
        .insert([
          {
            user_id: user.id,
            app_name: appName,
            website_url: finalUrl,
            package_name: isPackageAllowed ? packageName : 'com.webtoapp.app',
            version_code: isVersionAllowed ? versionCode : '1',
            version_name: isVersionAllowed ? versionName : '1.0.0',
            icon_url: finalIconUrl,
            splash_url: finalSplashUrl,
            no_ads: selectedPlan === 'pro',
            priority_support: selectedPlan === 'pro',
            build_type: activePlan.buildType,
            plan_id: selectedPlan
          }
        ])
        .select()
        .single();

      if (dbError) throw dbError;

      if (isFree) {
        try {
          const { data: sess } = await supabase.auth.getSession();
          fetch('/api/trigger-build', {
            method: 'POST',
            headers: { Authorization: `Bearer ${sess?.session?.access_token}` }
          }).catch(() => {});
        } catch (e) { /* backup schedule bhi chalta hai */ }
        toast.success("Build queued! Open 'My Builds' - it usually takes 3-5 minutes.");
        setAppName('');
        setWebsiteUrl('');
        setLoading(false);
        return;
      }

      const { data: sessData } = await supabase.auth.getSession();
      const apiRes = await fetch('/api/create-invoice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessData?.session?.access_token}`
        },
        body: JSON.stringify({ orderId: buildData.id })
      });

      const invoiceData = await apiRes.json();

      if (!apiRes.ok || !invoiceData.invoice_url) {
        throw new Error(invoiceData.error || "Failed to generate payment link");
      }

      window.location.href = invoiceData.invoice_url;

    } catch (err) {
      console.error(err);
      toast.error(`Error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto p-2">
      <div className="bg-[#0b0f19] border border-slate-800/80 rounded-2xl p-4 shadow-2xl">
        <form onSubmit={handleStartBuild} className="space-y-3.5">

          {/* 1. APP NAME */}
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">1. APP NAME *</label>
            <input
              type="text"
              placeholder="e.g. My Web App"
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              className="w-full bg-[#05070c] border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              required
            />
          </div>

          {/* 2. WEBSITE URL */}
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">2. WEBSITE URL *</label>
            <input
              type="url"
              placeholder="https://yourwebsite.com"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              className="w-full bg-[#05070c] border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              required
            />
          </div>

          {/* 3. APP ICON */}
          <div className="border border-slate-800/60 rounded-xl p-2.5 bg-[#070a12]">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[10px] font-bold text-slate-300 uppercase flex items-center gap-1.5">
                <ImageIcon size={12} className="text-indigo-400" />
                3. APP ICON
              </label>
              {!isIconAllowed && (
                <span className="text-[8px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded-full flex items-center gap-1">
                  <Lock size={9} /> $3+ Plans Only
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-slate-900 border border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                {iconFile ? (
                  <img src={iconPreview} alt="Custom Icon" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[7px] font-bold text-slate-500 text-center leading-tight">DEFAULT ICON</span>
                )}
              </div>

              <div className="flex-1">
                <input type="file" accept="image/*" ref={iconInputRef} onChange={handleIconChange} className="hidden" disabled={!isIconAllowed} />
                <button
                  type="button"
                  onClick={() => iconInputRef.current?.click()}
                  disabled={!isIconAllowed}
                  className={`w-full py-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border transition ${
                    !isIconAllowed
                      ? 'bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed'
                      : iconFile
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                      : 'bg-indigo-600/10 border-indigo-500/30 text-indigo-300 hover:bg-indigo-600/20'
                  }`}
                >
                  <Upload size={11} />
                  {iconFile ? 'Icon Selected' : 'Upload Icon'}
                </button>
              </div>
            </div>
          </div>

          {/* 4. SPLASH SCREEN ($3+ Enabled) */}
          <div className="border border-slate-800/60 rounded-xl p-2.5 bg-[#070a12]">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[10px] font-bold text-slate-300 uppercase flex items-center gap-1.5">
                <Sparkles size={12} className="text-purple-400" />
                4. SPLASH SCREEN
              </label>
              {!isSplashAllowed && (
                <span className="text-[8px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded-full flex items-center gap-1">
                  <Lock size={9} /> $3+ Plans Only
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <div className="w-10 h-12 rounded-lg bg-slate-900 border border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                {splashFile ? (
                  <img src={splashPreview} alt="Splash" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[7px] font-bold text-slate-500 text-center leading-tight">DEFAULT SPLASH</span>
                )}
              </div>

              <div className="flex-1">
                <input type="file" accept="image/*" ref={splashInputRef} onChange={handleSplashChange} className="hidden" disabled={!isSplashAllowed} />
                <button
                  type="button"
                  onClick={() => splashInputRef.current?.click()}
                  disabled={!isSplashAllowed}
                  className={`w-full py-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border transition ${
                    !isSplashAllowed
                      ? 'bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed'
                      : splashFile
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                      : 'bg-purple-600/10 border-purple-500/30 text-purple-300 hover:bg-purple-600/20'
                  }`}
                >
                  <Upload size={11} />
                  {splashFile ? 'Splash Selected' : 'Upload Splash'}
                </button>
              </div>
            </div>
          </div>

          {/* 5. SELECT BUILD PLAN */}
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1.5">5. SELECT BUILD PLAN</label>
            <div className="space-y-1.5">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  onClick={() => setSelectedPlan(plan.id)}
                  className={`relative px-3 py-2 rounded-xl border cursor-pointer transition flex items-center justify-between ${
                    selectedPlan === plan.id
                      ? 'bg-[#101929] border-emerald-500 shadow-md shadow-emerald-500/10'
                      : 'bg-[#0a0d14] border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  {plan.badge && (
                    <span className="absolute -top-1.5 right-3 bg-amber-500 text-black text-[8px] font-black px-1.5 py-0.2 rounded-full uppercase">
                      {plan.badge}
                    </span>
                  )}
                  <div>
                    <h3 className="font-bold text-xs text-white leading-tight">{plan.name}</h3>
                    <p className="text-[9px] text-slate-400 mt-0.5">{plan.desc}</p>
                  </div>
                  <div className="text-right pl-2">
                    <span className={`text-sm font-black ${plan.price === 0 ? 'text-emerald-400' : 'text-indigo-400'}`}>
                      ${plan.price}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* PACKAGE ID & VERSIONING OPTIONS (DYNAMIC BASED ON PLAN) */}
          {isPackageAllowed && (
            <div className="space-y-2 bg-[#070a12] p-2.5 rounded-xl border border-amber-500/30">
              <label className="block text-[9px] font-bold text-amber-400 uppercase">PACKAGE NAME & VERSION</label>
              <input
                type="text"
                value={packageName}
                onChange={(e) => setPackageName(e.target.value)}
                placeholder="com.mycompany.myapp"
                className="w-full bg-[#05070c] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-amber-300 font-mono focus:outline-none"
              />

              {isVersionAllowed ? (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="Code (1)"
                    value={versionCode}
                    onChange={(e) => setVersionCode(e.target.value)}
                    className="w-full bg-[#05070c] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    placeholder="Name (1.0.0)"
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    className="w-full bg-[#05070c] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              ) : (
                <p className="text-[8px] text-slate-500">Version editing is unlocked in $15 Pro Plan</p>
              )}
            </div>
          )}

          {/* PRO PLAN PERKS BADGE */}
          {selectedPlan === 'pro' && (
            <div className="flex items-center justify-around bg-emerald-500/10 border border-emerald-500/30 p-2 rounded-xl text-[9px] text-emerald-400 font-bold">
              <span className="flex items-center gap-1"><CheckCircle2 size={10} /> NO ADS INCLUDED</span>
              <span className="flex items-center gap-1"><CheckCircle2 size={10} /> VIP HELP SUPPORT</span>
            </div>
          )}

          {/* CLEAN ACTION BUTTON */}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-bold py-3 rounded-xl text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition shadow-xl disabled:opacity-50 mt-2"
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <>
                <Smartphone size={16} /> START BUILDING
              </>
            )}
          </button>

        </form>
      </div>
    </div>
  );
}
