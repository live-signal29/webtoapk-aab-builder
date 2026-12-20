import { createClient } from '@supabase/supabase-js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/* =====================================================================
   WebToApp build worker
   - GitHub Actions par chalta hai
   - Ek run mein poori queue (oldest first) process karta hai
   - User ka koi bhi text shell mein nahi jata (command injection safe)
   - Supabase keys Cordova/Gradle ko nahi milti
   ===================================================================== */

const TIME_BUDGET_MS = 35 * 60 * 1000; // ek run mein max 35 minute
const MAX_ATTEMPTS = 2;                // infra error par 1 retry
const STALE_MINUTES = 45;              // atki hui 'building' build wapas queue mein

export const DEFAULT_PACKAGE = 'com.webtoapp.app';

/** User ko dikhne wali error (safe message) */
export class UserError extends Error {}

/* ---------------------------- pure helpers --------------------------- */

const JAVA_RESERVED = new Set([
  'abstract','assert','boolean','break','byte','case','catch','char','class','const',
  'continue','default','do','double','else','enum','extends','final','finally','float',
  'for','goto','if','implements','import','instanceof','int','interface','long','native',
  'new','package','private','protected','public','return','short','static','strictfp',
  'super','switch','synchronized','this','throw','throws','transient','try','void',
  'volatile','while','true','false','null',
]);

export function cleanAppName(name) {
  const n = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f<>&"'`\\$]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
  return n || 'My Web App';
}

export function cleanPackage(pkg) {
  const p = String(pkg ?? '').trim().toLowerCase();
  if (!p) return DEFAULT_PACKAGE;
  const ok =
    /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(p) &&
    p.length <= 100 &&
    p.split('.').every((s) => !JAVA_RESERVED.has(s));
  if (!ok) throw new UserError('Invalid package name. Use something like com.mycompany.myapp');
  return p;
}

export function cleanVersion(code, name) {
  const c = String(code ?? '1');
  if (!/^\d{1,9}$/.test(c) || Number(c) < 1 || Number(c) > 2100000000) {
    throw new UserError('Invalid version code.');
  }
  const n = String(name ?? '1.0.0');
  if (!/^[0-9A-Za-z._-]{1,20}$/.test(n)) throw new UserError('Invalid version name.');
  return { versionCode: String(parseInt(c, 10)), versionName: n };
}

export function cleanUrl(u) {
  let url;
  try {
    url = new URL(String(u ?? '').trim());
  } catch {
    throw new UserError('Website URL is not valid.');
  }
  if (url.protocol !== 'https:') {
    throw new UserError('Website URL must start with https:// (Android blocks insecure http sites).');
  }
  return url.toString();
}

export function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function slug(s) {
  return (
    String(s ?? '')
      .normalize('NFKD')
      .replace(/[^\x00-\x7F]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 30) || 'app'
  );
}

const DENSITIES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

/** Cordova ki config.xml ko safely patch karta hai */
export function patchConfigXml(xml, { appName, url, versionName, versionCode, hasIcons, splashBg }) {
  let out = xml;

  if (!/<widget\s[^>]*>/.test(out)) throw new Error('config.xml: <widget> not found');
  if (!/<content\s+src="[^"]*"\s*\/>/.test(out)) throw new Error('config.xml: <content> not found');

  out = out.replace(/<widget\s([^>]*)>/, (_m, attrs) => {
    const a = attrs
      .replace(/(^|\s)(version|android-versionCode)="[^"]*"/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return `<widget ${a} version="${versionName}" android-versionCode="${versionCode}">`;
  });

  out = out.replace(/<name>[\s\S]*?<\/name>/, () => `<name>${xmlEscape(appName)}</name>`);
  out = out.replace(/<content\s+src="[^"]*"\s*\/>/, () => `<content src="${xmlEscape(url)}" />`);

  let extras =
    '    <access origin="*" />\n' +
    '    <allow-navigation href="*" />\n' +
    '    <preference name="Orientation" value="default" />\n';

  if (splashBg) {
    extras +=
      '    <preference name="AndroidWindowSplashScreenAnimatedIcon" value="res/splash/splash.png" />\n' +
      `    <preference name="AndroidWindowSplashScreenBackground" value="${splashBg}" />\n`;
  }

  if (hasIcons) {
    const iconXml = Object.keys(DENSITIES)
      .map((d) => `        <icon density="${d}" src="res/icon/${d}.png" />`)
      .join('\n');
    if (/<platform\s+name="android">/.test(out)) {
      out = out.replace(/<platform\s+name="android">/, (m) => `${m}\n${iconXml}`);
    } else {
      extras += `    <platform name="android">\n${iconXml}\n    </platform>\n`;
    }
  }

  out = out.replace('</widget>', () => `${extras}</widget>`);
  return out;
}

/* ------------------------------ runtime ------------------------------ */

let supabase;
let SUPABASE_URL;

// Cordova/Gradle ko Supabase keys nahi milni chahiye
const childEnv = { ...process.env };
for (const k of ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_URL', 'GITHUB_TOKEN']) {
  delete childEnv[k];
}

function run(cmd, args, cwd, extraEnv = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    env: { ...childEnv, ...extraEnv },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) throw new Error(`${cmd} could not start: ${r.error.message}`);
  if (r.status !== 0) {
    const tail = `${r.stderr || ''}\n${r.stdout || ''}`.trim().slice(-700);
    throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed (exit ${r.status}): ${tail}`);
  }
}
const cordova = (args, cwd) => run('npx', ['--yes', 'cordova', ...args], cwd);

async function dbUpdate(id, patch) {
  const { error } = await supabase.from('builds').update(patch).eq('id', id);
  if (error) console.error(`DB update failed for ${id}:`, error.message);
}

async function recoverStale() {
  const cutoff = new Date(Date.now() - STALE_MINUTES * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('builds')
    .select('id, attempts')
    .eq('status', 'building')
    .lt('started_at', cutoff);
  if (error) return console.error('recoverStale:', error.message);
  for (const b of data || []) {
    if ((b.attempts || 0) >= MAX_ATTEMPTS) {
      await dbUpdate(b.id, { status: 'failed', error_message: 'Build timed out. Please try again.' });
    } else {
      await dbUpdate(b.id, { status: 'pending' });
    }
    console.log(`Recovered stale build ${b.id}`);
  }
}

async function claimNext() {
  const { data: cand, error } = await supabase
    .from('builds')
    .select('*')
    .eq('status', 'pending')
    .eq('payment_status', 'paid')
    .order('created_at', { ascending: true })
    .limit(1);
  if (error) throw new Error(`Queue read failed: ${error.message}`);
  if (!cand || cand.length === 0) return null;

  const row = cand[0];
  const { data: claimed, error: cErr } = await supabase
    .from('builds')
    .update({
      status: 'building',
      started_at: new Date().toISOString(),
      attempts: (row.attempts || 0) + 1,
      error_message: null,
    })
    .eq('id', row.id)
    .eq('status', 'pending') // koi aur worker pehle utha chuka ho to skip
    .select()
    .maybeSingle();
  if (cErr) throw new Error(`Claim failed: ${cErr.message}`);
  return claimed; // null ho sakta hai
}

async function downloadImage(url) {
  const prefix = `${SUPABASE_URL}/storage/v1/object/public/app-assets/`;
  if (!url || !url.startsWith(prefix)) throw new Error('image url not from our storage');
  const r = await fetch(url);
  if (!r.ok) throw new Error(`image download HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 3 * 1024 * 1024) throw new Error('image too large');
  return buf;
}

/** Custom icon / splash taiyar karta hai. Fail ho to default par fallback (build fail nahi hoti). */
async function prepareAssets(build, appDir) {
  const result = { hasIcons: false, splashBg: null };
  if (!build.icon_url && !build.splash_url) return result;

  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    console.warn('sharp not available - using default icon/splash');
    return result;
  }

  if (build.icon_url) {
    try {
      const buf = await downloadImage(build.icon_url);
      const dir = path.join(appDir, 'res', 'icon');
      fs.mkdirSync(dir, { recursive: true });
      for (const [d, size] of Object.entries(DENSITIES)) {
        await sharp(buf).resize(size, size, { fit: 'cover' }).png().toFile(path.join(dir, `${d}.png`));
      }
      result.hasIcons = true;
    } catch (e) {
      console.warn('Custom icon skipped:', e.message);
    }
  }

  if (build.splash_url) {
    try {
      const buf = await downloadImage(build.splash_url);
      const dir = path.join(appDir, 'res', 'splash');
      fs.mkdirSync(dir, { recursive: true });
      const flat = await sharp(buf).flatten({ background: '#ffffff' }).toBuffer();
      const px = await sharp(flat).resize(1, 1).raw().toBuffer();
      const hex = '#' + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
      await sharp(buf)
        .resize(192, 192, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .extend({ top: 48, bottom: 48, left: 48, right: 48, background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toFile(path.join(dir, 'splash.png'));
      result.splashBg = hex;
    } catch (e) {
      console.warn('Custom splash skipped:', e.message);
    }
  }
  return result;
}

async function uploadOutput(localPath, remotePath, contentType) {
  const body = fs.readFileSync(localPath);
  const { error } = await supabase.storage
    .from('build-outputs')
    .upload(remotePath, body, { contentType, upsert: true });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return supabase.storage.from('build-outputs').getPublicUrl(remotePath).data.publicUrl;
}

async function compile(build) {
  const id = build.id;
  const appName = cleanAppName(build.app_name);
  const url = cleanUrl(build.website_url);
  const appId = cleanPackage(build.package_name || DEFAULT_PACKAGE);
  const { versionCode, versionName } = cleanVersion(build.version_code, build.version_name);
  const type = ['apk', 'aab', 'both'].includes(build.build_type) ? build.build_type : 'apk';
  const wantApk = type === 'apk' || type === 'both';
  const wantAab = type === 'aab' || type === 'both';

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `build_${id.slice(0, 8)}_`));
  try {
    const appDir = path.join(tmp, 'app');

    console.log(`[${id}] Creating Cordova project...`);
    cordova(['create', appDir, appId, appName], tmp);
    cordova(['platform', 'add', 'android'], appDir);

    const assets = await prepareAssets(build, appDir);

    const cfgPath = path.join(appDir, 'config.xml');
    const patched = patchConfigXml(fs.readFileSync(cfgPath, 'utf8'), {
      appName, url, versionName, versionCode,
      hasIcons: assets.hasIcons, splashBg: assets.splashBg,
    });
    fs.writeFileSync(cfgPath, patched);

    const base = `${build.user_id}/${id}`;
    const fileBase = `${slug(appName)}-${versionName}`;
    const out = { apkUrl: null, aabUrl: null, keystoreUrl: null, keystoreAlias: null, keystorePass: null, note: null };

    if (wantApk) {
      console.log(`[${id}] Building APK...`);
      cordova(['build', 'android'], appDir);
      const apk = path.join(appDir, 'platforms/android/app/build/outputs/apk/debug/app-debug.apk');
      if (!fs.existsSync(apk)) throw new Error('APK file not found after build');
      out.apkUrl = await uploadOutput(apk, `${base}/${fileBase}.apk`, 'application/vnd.android.package-archive');
    }

    if (wantAab) {
      try {
        console.log(`[${id}] Building AAB...`);
        const pass = crypto.randomBytes(12).toString('hex');
        console.log(`::add-mask::${pass}`);
        const alias = 'upload';
        const ks = path.join(tmp, 'upload-keystore.jks');
        run(
          'keytool',
          ['-genkeypair', '-keystore', ks, '-storepass:env', 'KS_PASS', '-keypass:env', 'KS_PASS',
           '-alias', alias, '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
           '-dname', `CN=${slug(appName)}, O=WebToApp, C=US`],
          tmp,
          { KS_PASS: pass },
        );
        fs.writeFileSync(
          path.join(appDir, 'build.json'),
          JSON.stringify({ android: { release: { keystore: ks, storePassword: pass, alias, password: pass, keystoreType: 'jks' } } }),
        );
        cordova(['build', 'android', '--release', '--buildConfig=build.json', '--', '--packageType=bundle'], appDir);
        const aab = path.join(appDir, 'platforms/android/app/build/outputs/bundle/release/app-release.aab');
        if (!fs.existsSync(aab)) throw new Error('AAB file not found after build');
        out.aabUrl = await uploadOutput(aab, `${base}/${fileBase}.aab`, 'application/octet-stream');
        out.keystoreUrl = await uploadOutput(ks, `${base}/upload-keystore.jks`, 'application/octet-stream');
        out.keystoreAlias = alias;
        out.keystorePass = pass;
      } catch (e) {
        if (!out.apkUrl) throw e; // sirf AAB maanga tha -> fail
        console.error('AAB failed (APK is fine):', e.message);
        out.note = 'APK is ready, but the AAB could not be generated. Please contact support.';
      }
    }
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function processBuild(build) {
  console.log(`\n=== Build ${build.id} | ${build.app_name} | ${build.build_type} | attempt ${build.attempts} ===`);
  try {
    const r = await compile(build);
    await dbUpdate(build.id, {
      status: 'completed',
      download_url: r.apkUrl || r.aabUrl,
      apk_download_url: r.apkUrl,
      aab_download_url: r.aabUrl,
      keystore_url: r.keystoreUrl,
      keystore_alias: r.keystoreAlias,
      keystore_password: r.keystorePass,
      error_message: r.note,
    });
    console.log(`Build ${build.id} completed.`);
  } catch (err) {
    console.error(`Build ${build.id} failed:`, err.message);
    if (err instanceof UserError) {
      await dbUpdate(build.id, { status: 'failed', error_message: err.message });
    } else if ((build.attempts || 0) < MAX_ATTEMPTS) {
      console.log('Will retry once.');
      await dbUpdate(build.id, { status: 'pending', debug_error: String(err.message).slice(0, 1500) });
    } else {
      await dbUpdate(build.id, {
        status: 'failed',
        error_message: 'Build failed while compiling your app. Please check your website URL and try again.',
        debug_error: String(err.message).slice(0, 1500),
      });
    }
  }
}

async function main() {
  SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SUPABASE_URL || !key) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    process.exit(1);
  }
  supabase = createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const started = Date.now();
  await recoverStale();

  let done = 0;
  while (Date.now() - started < TIME_BUDGET_MS) {
    const build = await claimNext();
    if (!build) {
      // ya to queue khali hai ya kisi aur ne claim kar li; dobara check
      const { count } = await supabase
        .from('builds').select('id', { count: 'exact', head: true })
        .eq('status', 'pending').eq('payment_status', 'paid');
      if (!count) break;
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    await processBuild(build);
    done++;
  }
  console.log(`\nDone. Processed ${done} build(s).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
