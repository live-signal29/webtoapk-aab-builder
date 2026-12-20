import { createClient } from '@supabase/supabase-js';

// Qeemat SERVER decide karta hai (user frontend se qeemat nahi bhej sakta)
const PLANS = {
  aab: { price: 3, name: 'Play Store AAB' },
  custom: { price: 8, name: 'Custom Package' },
  pro: { price: 15, name: 'Pro Bundle' },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const apiKey = process.env.NOWPAYMENTS_API_KEY;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const missing = [];
  if (!apiKey) missing.push('NOWPAYMENTS_API_KEY');
  if (!url) missing.push('SUPABASE_URL');
  if (!serviceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) {
    console.error('create-invoice: missing env vars:', missing.join(', '));
    return res.status(500).json({ error: `Payments are not configured yet (missing in Vercel: ${missing.join(', ')})` });
  }

  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { data: auth, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !auth?.user) return res.status(401).json({ error: 'Please sign in again.' });

    const { orderId } = req.body || {};
    const { data: build } = await admin
      .from('builds')
      .select('id, user_id, plan_id, app_name, payment_status')
      .eq('id', orderId)
      .maybeSingle();

    if (!build || build.user_id !== auth.user.id) return res.status(404).json({ error: 'Order not found' });
    if (build.payment_status === 'paid') return res.status(400).json({ error: 'Already paid' });

    const plan = PLANS[build.plan_id];
    if (!plan) return res.status(400).json({ error: 'Invalid plan' });

    const site = process.env.SITE_URL || req.headers.origin || '';
    const response = await fetch('https://api.nowpayments.io/v1/invoice', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        price_amount: plan.price,
        price_currency: 'usd',
        order_id: String(build.id),
        order_description: `WebToApp ${plan.name} (${build.app_name})`,
        ipn_callback_url: `${site}/api/nowpayments-webhook`,
        success_url: `${site}/?status=success`,
        cancel_url: `${site}/?status=cancelled`,
      }),
    });
    const data = await response.json();
    if (!response.ok || !data.invoice_url) {
      return res.status(500).json({ error: data.message || 'Payment provider error' });
    }
    return res.status(200).json({ invoice_url: data.invoice_url });
  } catch (err) {
    console.error('create-invoice:', err);
    return res.status(500).json({ error: 'Could not create invoice' });
  }
}
