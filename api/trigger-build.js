import { createClient } from '@supabase/supabase-js';

// Website se build queue hote hi GitHub worker ko foran start karta hai.
// Agar GITHUB_TOKEN set nahi to bhi theek: backup schedule (har 10 min) build utha lega.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(200).json({ triggered: false, reason: 'server not configured' });

  try {
    const admin = createClient(url, key, { auth: { persistSession: false } });

    // Sirf logged-in user trigger kar sake
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return res.status(401).json({ error: 'Not signed in' });

    // Sirf tab trigger karo jab sach mein koi paid build queue mein ho
    const { count } = await admin
      .from('builds')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending')
      .eq('payment_status', 'paid');
    if (!count) return res.status(200).json({ triggered: false, reason: 'nothing queued' });

    const ghToken = process.env.GITHUB_TOKEN;
    if (!ghToken) return res.status(200).json({ triggered: false, reason: 'GITHUB_TOKEN not set' });

    const repo = process.env.GITHUB_REPO || 'live-signal29/webtoapk-aab-builder';
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/build-apk.yml/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'webtoapp-builder',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: process.env.GITHUB_BRANCH || 'main' }),
    });
    return res.status(200).json({ triggered: r.status === 204 });
  } catch (err) {
    console.error('trigger-build:', err);
    return res.status(200).json({ triggered: false });
  }
}
