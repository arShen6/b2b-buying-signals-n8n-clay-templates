// Standalone zero-dependency Node 20 script for $0 weekly GitHub Actions SEC Form D curated sample updates.
// Extracts newly funded US operating corporations ($1M+ closed), strips hedge funds/SPVs/banks/miners/breweries,
// deduplicates by SEC CIK, verifies live domains with anti-collision guards, and writes a zero-blank-row sample.

import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';

const SEC_USER_AGENT = 'B2BBuyingSignalsWeeklyTracker/1.0 (github.com/arShen6/b2b-buying-signals-n8n-clay-templates)';
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SEC_MIN_INTERVAL_MS = 230;
let lastSecAt = 0;

const STRICT_FUND_RE = /\b(?:l\.?p\.?|master\s+fund|feeder(?:\s+fund)?|venture\s+fund|hedge\s+fund|credit\s+fund|income\s+fund|equity\s+fund|growth\s+fund|alpha\s+fund|private\s+fund|pooled\s+fund|fund\s+[ivxlcdm0-9]+|funds\s+[ivxlcdm0-9]+|capital\s+partners|investment\s+partners|equity\s+partners|partners\s+[ivxlcdm0-9]+|ventures?\s+[ivxlcdm0-9]+|spv|opportunity\s+zone|qozf|reit|a\s+series\s+of|series\s+of\s+|investment\s+trust|statutory\s+trust|real\s+estate\s+trust|grantor\s+trust|family\s+trust|asset\s+management|investors?\s+llc|funding\s+group\s+llc|holdings?\s+lp|co-?invest(?:ment)?\s+(?:lp|llc|fund|vehicle)|carry\s+vehicle)\b/i;

const TRADITIONAL_NON_STARTUP_INDUSTRIES = new Set([
  'real estate', 'commercial', 'residential', 'reits and finance', 'other real estate',
  'pooled investment fund', 'oil and gas', 'coal mining', 'electric utilities',
  'energy conservation', 'other energy', 'commercial banking', 'agriculture',
  'restaurants', 'lodging and conventions',
]);

const TRADITIONAL_NAME_RE = /\b(?:ban[ck]shares?|ban[ck]corp|community\s+bank|national\s+bank|state\s+bank|savings\s+bank|credit\s+union|(?:gold|silver|copper|lithium|uranium|cobalt|graphite)\s+(?:corp\.?|corporation|inc\.?|ltd\.?|limited|mining|minerals?|resources?|exploration)|mining\s+(?:corp\.?|corporation|inc\.?|ltd\.?|co\.?|company)|minerals?\s+(?:corp\.?|corporation|inc\.?|ltd\.?|llc)|mineral\s+rights|brewing\s+(?:co\.?|company|corp\.?|inc\.?|llc)|brewery|distillery|distilling\s+(?:co\.?|company|inc\.?)|winery|vineyards?|petroleum\s+(?:corp\.?|inc\.?|co\.?)|oil\s+(?:&|and)\s+gas|cattle\s+co\.?|ranches)\b/i;

const LEGAL_SUFFIX_RE = /\b(?:incorporated|inc\.?|corporation|corp\.?|limited|ltd\.?|l\.?l\.?c\.?|l\.?p\.?|p\.?b\.?c\.?|p\.?c\.?|co\.?|company|holdings?|group|enterprises?|international|global|usa|us)\b/gi;
const STRIPPABLE_WRAPPERS = new Set(['technologies', 'technology', 'tech', 'labs', 'lab', 'laboratories', 'therapeutics', 'biosciences', 'pharmaceuticals', 'pharma', 'systems', 'solutions', 'platform', 'platforms', 'software', 'networks', 'digital', 'studios', 'industries', 'ventures', 'cards', 'services']);
const GENERIC_TOKENS = new Set(['apex', 'nova', 'atlas', 'beacon', 'nexus', 'vertex', 'vanguard', 'summit', 'pinnacle', 'prime', 'alpha', 'beta', 'delta', 'omega', 'first', 'united', 'american', 'national', 'capital', 'ventures', 'partners', 'labs', 'lab', 'tech', 'technologies', 'technology', 'software', 'systems', 'solutions', 'digital', 'data', 'cloud', 'ai', 'bio', 'biotech', 'health', 'healthcare', 'medical', 'therapeutics', 'pharma', 'robotics', 'games', 'media', 'studio', 'network', 'platform', 'energy', 'power', 'safety', 'legal', 'financial', 'finance', 'services', 'consulting', 'management', 'properties', 'realty', 'development', 'investments', 'funding', 'holdings', 'group', 'research', 'security', 'cyber', 'global', 'world', 'new', 'next', 'cards', 'surgical', 'strategic', 'resources', 'pacific', 'atlantic', 'federal', 'general', 'standard', 'modern', 'advanced', 'premier', 'core', 'smart', 'direct', 'horizon', 'frontier', 'heritage', 'legacy', 'liberty', 'commercial', 'industrial', 'enterprise']);

const BLOCKED_HOSTS_RE = /(?:^|\.)(?:linkedin\.com|crunchbase\.com|github\.io|github\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|linktr\.ee|substack\.com|medium\.com|sec\.gov|godaddy\.com|sedo\.com|sedoparking\.com|dan\.com|afternic\.com|hugedomains\.com|namecheap\.com|squarespace\.com|wixsite\.com|wordpress\.com|blogspot\.com|wikipedia\.org|brandbucket\.com|atom\.com)$/i;
const PARKED_RE = /(?:domain\s+is\s+for\s+sale|buy\s+this\s+domain|parked\s+free|courtesy\s+of\s+godaddy|hugedomains|sedoparking|afternic|dan\.com|just\s+a\s+moment\.\.\.|attention\s+required!\s*\|\s*cloudflare|access\s+denied|403\s+forbidden|404\s+not\s+found|under\s+construction)/i;
const PLACEHOLDER_TITLE_RE = /\b(?:coming\s+soon|under\s+construction|for\s+sale|parked|redirecting|beta\s+waitlist|default\s+page|page\s+not\s+found|404)\b/i;
const NON_LATIN_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\u0590-\u05ff]/;

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&mdash;|&#8212;/gi, '—')
    .replace(/&ndash;|&#8211;/gi, '–').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
}

function xmlTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? decodeEntities(m[1].replace(/<[^>]+>/g, ' ')) : '';
}

function xmlBlock(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1] : '';
}

function getSecTodayIso() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year').value}-${parts.find((p) => p.type === 'month').value}-${parts.find((p) => p.type === 'day').value}`;
}

function addDays(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

async function secFetch(url) {
  const wait = Math.max(0, SEC_MIN_INTERVAL_MS - (Date.now() - lastSecAt));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSecAt = Date.now();
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 15000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json, application/xml, */*' }, signal: c.signal });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } finally {
    clearTimeout(t);
  }
}

function parseFormD(xml, meta) {
  const issuer = xmlBlock(xml, 'primaryIssuer');
  const offering = xmlBlock(xml, 'offeringData');
  if (!issuer || !offering) return null;

  const companyName = xmlTag(issuer, 'entityName') || meta.displayName;
  const entityType = xmlTag(issuer, 'entityType');
  if (!/corporation/i.test(entityType)) return null;

  const industryGroup = xmlTag(xmlBlock(offering, 'industryGroup'), 'industryGroupType') || 'Other';
  const indLower = industryGroup.toLowerCase();
  if (TRADITIONAL_NON_STARTUP_INDUSTRIES.has(indLower)) return null;
  if (STRICT_FUND_RE.test(companyName) || TRADITIONAL_NAME_RE.test(companyName)) return null;
  if (/<isPooledInvestmentFundType>\s*true\s*<\/isPooledInvestmentFundType>/i.test(offering)) return null;
  if (/<isMineralPropertyType>\s*true\s*<\/isMineralPropertyType>/i.test(offering)) return null;
  if (/<isBusinessCombinationTransaction>\s*true\s*<\/isBusinessCombinationTransaction>/i.test(offering)) return null;
  if (/<investmentFundType>/i.test(offering)) return null;
  if (/<item>\s*3c/i.test(offering)) return null;

  const sales = xmlBlock(offering, 'offeringSalesAmounts');
  const soldRaw = xmlTag(sales, 'totalAmountSold').replace(/[$,\s]/g, '');
  const offRaw = xmlTag(sales, 'totalOfferingAmount').replace(/[$,\s]/g, '');
  const soldUsd = Number(soldRaw);
  const offeringUsd = Number(offRaw);
  if (!Number.isFinite(soldUsd) || soldUsd < 1000000) return null;

  const addr = xmlBlock(issuer, 'issuerAddress');
  const issuerCity = xmlTag(addr, 'city');
  const issuerState = xmlTag(addr, 'stateOrCountry');
  const issuerPhone = xmlTag(issuer, 'issuerPhoneNumber');

  const sig = xmlBlock(offering, 'signature');
  let leadExec = xmlTag(sig, 'nameOfSigner');
  let leadTitle = xmlTag(sig, 'signatureTitle');
  const firstPerson = xmlBlock(xml, 'relatedPersonInfo');
  if (!leadExec && firstPerson) {
    const fn = xmlTag(firstPerson, 'firstName');
    const ln = xmlTag(firstPerson, 'lastName');
    leadExec = `${fn} ${ln}`.trim();
    leadTitle = xmlTag(firstPerson, 'relationshipClarification') || xmlTag(firstPerson, 'relationship') || 'Executive';
  }
  leadTitle = (leadTitle || 'Executive')
    .replace(/Chief Executive Officer/i, 'CEO')
    .replace(/Chief Financial Officer/i, 'CFO')
    .replace(/Vice President/i, 'VP')
    .replace(/President and CEO/i, 'President & CEO');

  const adshClean = meta.adsh.replace(/-/g, '');
  return {
    filingDate: meta.fileDate,
    cik: meta.cikNum,
    company: companyName,
    state: issuerState,
    city: issuerCity,
    phone: issuerPhone,
    industry: industryGroup,
    soldUsd,
    offeringUsd: Number.isFinite(offeringUsd) ? offeringUsd : null,
    leadExec: leadExec || 'Executive',
    leadTitle,
    secUrl: `https://www.sec.gov/Archives/edgar/data/${meta.cikNum}/${adshClean}/xslFormDX01/${meta.docFile}`,
  };
}

function buildCandidates(name) {
  const clean = name.replace(/[,.'"()&/\\]/g, ' ').replace(LEGAL_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
  const tokens = clean.toLowerCase().split(/\s+/).filter((t) => /^[a-z0-9-]+$/.test(t));
  const distinctive = tokens.filter((t) => !GENERIC_TOKENS.has(t) && t.length >= 4 && !/^\d+$/.test(t));
  const joined = tokens.join('');
  if (tokens.length === 0 || (distinctive.length === 0 && (tokens.length < 2 || joined.length < 7))) {
    return { tokens: [], distinctive: [], stemTokens: [], candidates: [] };
  }
  const stemTokens = [...tokens];
  while (stemTokens.length > 1 && STRIPPABLE_WRAPPERS.has(stemTokens[stemTokens.length - 1])) stemTokens.pop();
  const stemJoined = stemTokens.join('');
  const cands = new Set();
  if (joined.length >= 4 && joined.length <= 28) {
    for (const tld of ['.com', '.ai', '.io', '.co']) cands.add(`${joined}${tld}`);
    if (tokens.length === 1 && joined.length <= 12) cands.add(`${joined}.us`);
  }
  if (tokens.length >= 2 && tokens.join('-').length <= 28) cands.add(`${tokens.join('-')}.com`);
  if (stemJoined && stemJoined !== joined && (stemTokens.length >= 2 || (distinctive.includes(stemTokens[0]) && stemJoined.length >= 5))) {
    for (const tld of ['.com', '.ai', '.io']) cands.add(`${stemJoined}${tld}`);
  }
  return { tokens, distinctive, stemTokens, candidates: [...cands].slice(0, 12) };
}

function detectTech(html, mxHosts) {
  const stack = [];
  const add = (label) => { if (!stack.includes(label)) stack.push(label); };
  const h = html.toLowerCase();
  if (/hs-scripts\.com|js\.hsforms\.net|hubspot/i.test(h)) add('HubSpot');
  if (/cdn\.segment\.com|analytics\.js/i.test(h)) add('Segment');
  if (/__next_data__|_next\/static/i.test(h)) add('Next.js');
  if (/webflow\.com|data-wf-site/i.test(h)) add('Webflow');
  if (/wp-content\/|wp-includes\//i.test(h)) add('WordPress');
  if (/cdn\.shopify\.com|shopify/i.test(h)) add('Shopify');
  if (/squarespace\.com|static1\.squarespace/i.test(h)) add('Squarespace');
  if (/js\.stripe\.com/i.test(h)) add('Stripe');
  if (/zendesk\.com|zdassets/i.test(h)) add('Zendesk');
  if (/intercom\.io|intercomcdn/i.test(h)) add('Intercom');
  if (/googletagmanager\.com/i.test(h)) add('GTM');
  const mxStr = mxHosts.join(' ').toLowerCase();
  if (/google\.com|googlemail\.com/.test(mxStr)) add('Google Workspace');
  else if (/outlook\.com|protection\.outlook/.test(mxStr)) add('Microsoft 365');
  return stack.slice(0, 3);
}

async function resolveDnsAndVerify(lead) {
  const { tokens, distinctive, stemTokens, candidates } = buildCandidates(lead.company);
  if (!candidates.length) return null;

  const live = (await Promise.all(candidates.map(async (d) => {
    try {
      await Promise.race([dns.resolve4(d), new Promise((_, rej) => setTimeout(() => rej(), 1000))]);
      return d;
    } catch { return null; }
  }))).filter(Boolean).slice(0, 4);
  if (!live.length) return null;

  const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const joined = tokens.join('');
  const stemJoined = stemTokens.join('');

  for (const cand of live) {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), 3000);
    try {
      const res = await fetch(`https://${cand}`, { redirect: 'follow', headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: c.signal });
      if (!res.ok) continue;
      const host = new URL(res.url).hostname.replace(/^www\./i, '').toLowerCase();
      if (BLOCKED_HOSTS_RE.test(host) || /\.(?:org|edu|gov|mil)$/i.test(host)) continue;
      const html = await res.text();
      if (html.length < 300) continue;
      const head = html.slice(0, 65000);
      if (PARKED_RE.test(head.slice(0, 25000))) continue;

      const rawTitle = decodeEntities((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const ogTitle = decodeEntities(((head.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || head.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)) || [])[1] || '');
      const metaDesc = decodeEntities(((head.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) || head.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i) || head.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)) || [])[1] || '');
      const title = rawTitle || ogTitle;
      if (!title || PLACEHOLDER_TITLE_RE.test(title) || NON_LATIN_RE.test(title)) continue;
      if (title.toLowerCase().replace(/[^a-z0-9]/g, '') === host.replace(/[^a-z0-9]/g, '')) continue;

      const banner = `${rawTitle} ${ogTitle}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
      const sld = host.split('.')[0];
      const allIn = tokens.every((t) => new RegExp(`\\b${escapeRe(t)}\\b`).test(banner)) || (joined.length >= 5 && banner.replace(/\s+/g, '').includes(joined));
      const stemIn = stemJoined.length >= 5 && (stemTokens.every((t) => new RegExp(`\\b${escapeRe(t)}\\b`).test(banner)) || banner.replace(/\s+/g, '').includes(stemJoined));
      const fullSld = sld === joined || sld === tokens.join('-');
      const stemSld = sld === stemJoined || sld === stemTokens.join('-');

      const lowerHtml = `${head}\n${html.slice(-25000)}`.toLowerCase();
      const cityHit = lead.city && lead.city.length >= 4 && lowerHtml.includes(lead.city.toLowerCase());
      const stateHit = lead.state && lead.state.length === 2 && new RegExp(`\\b${lead.state.toLowerCase()}\\b`).test(lowerHtml);

      if (distinctive.length === 0 && (!fullSld || !allIn || !cityHit)) continue;
      if (allIn && fullSld) {
        // exact verified match
      } else if (stemIn && stemSld && stemTokens.length >= 2) {
        // multi-word stem match
      } else if (stemIn && stemSld && stemTokens.length === 1 && distinctive.includes(stemTokens[0]) && (cityHit || stateHit)) {
        // single-word stem with geo corroboration
      } else {
        continue;
      }

      let mxHosts = [];
      try {
        const mx = await Promise.race([dns.resolveMx(host), new Promise((_, rej) => setTimeout(() => rej(), 1000))]);
        mxHosts = mx.map((m) => m.exchange);
      } catch { /* ignore */ }

      const summary = (title.length >= 22 && !/^home\s*\|/i.test(title) && !/homepage/i.test(title))
        ? title.slice(0, 85)
        : (metaDesc.length >= 20 ? metaDesc.slice(0, 85) : title.slice(0, 85));

      const liMatch = html.match(/https?:\/\/(?:www\.)?linkedin\.com\/company\/[a-z0-9_-]+/i);
      return {
        domain: host,
        whatTheyBuild: summary.replace(/\|/g, '—').trim(),
        techStack: detectTech(html, mxHosts),
        linkedin: liMatch ? liMatch[0] : '',
      };
    } catch { /* ignore */ } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function fmtM(usd) {
  return `$${(Math.round(usd / 1e5) / 10).toFixed(1)}M`;
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const enddt = getSecTodayIso();
  const startdt = addDays(enddt, -7);
  console.log(`Fetching SEC Form D filings (${startdt}..${enddt})...`);

  const seenAdsh = new Set();
  const seenCiks = new Set();
  const qualified = [];
  let totalRawHits = 0;
  let skippedFunds = 0;
  let skippedTrad = 0;
  let xmlFetched = 0;

  for (let from = 0; from < 800 && xmlFetched < 140 && qualified.length < 40; from += 100) {
    const res = await secFetch(`https://efts.sec.gov/LATEST/search-index?forms=D&dateRange=custom&startdt=${startdt}&enddt=${enddt}&from=${from}&size=100`);
    if (!res.ok) throw new Error(`EFTS failed HTTP ${res.status}`);
    const data = JSON.parse(res.text);
    if (from === 0) totalRawHits = data?.hits?.total?.value || 0;
    const hits = data?.hits?.hits || [];
    if (!hits.length) break;

    for (const hit of hits) {
      if (xmlFetched >= 140 || qualified.length >= 40) break;
      const src = hit._source || {};
      const adsh = src.adsh;
      if (!adsh || seenAdsh.has(adsh) || src.form === 'D/A') continue;
      seenAdsh.add(adsh);

      const items = (src.items || []).map((i) => String(i).toUpperCase());
      const disp = String(src.display_names?.[0] || '').replace(/\(CIK\s*\d+\)/gi, '').trim();
      if (items.some((c) => c === '3C' || c.startsWith('3C.')) || STRICT_FUND_RE.test(disp)) { skippedFunds++; continue; }
      if (TRADITIONAL_NAME_RE.test(disp)) { skippedTrad++; continue; }

      const cikNum = String(Number(src.ciks?.[0] || '') || '');
      if (!cikNum || cikNum === '0' || seenCiks.has(cikNum)) continue;

      const docFile = (String(hit._id || '').split(':')[1] || 'primary_doc.xml').split('/').pop();
      xmlFetched++;
      try {
        const xmlRes = await secFetch(`https://www.sec.gov/Archives/edgar/data/${cikNum}/${adsh.replace(/-/g, '')}/primary_doc.xml`);
        if (!xmlRes.ok) continue;
        const lead = parseFormD(xmlRes.text, { adsh, cikNum, fileDate: src.file_date, displayName: disp, docFile });
        if (!lead) continue;
        seenCiks.add(cikNum);
        qualified.push(lead);
      } catch { /* skip transient */ }
    }
  }

  qualified.sort((a, b) => b.soldUsd - a.soldUsd);
  const verified = [];
  for (const lead of qualified) {
    if (verified.length >= 15) break;
    const info = await resolveDnsAndVerify(lead);
    if (info) {
      verified.push({ ...lead, ...info });
    }
  }

  if (verified.length < 3) {
    console.log(`Only ${verified.length} verified startups found in window (possible SEC holiday week); preserving existing report.`);
    return;
  }

  const sumM = (verified.reduce((s, x) => s + x.soldUsd, 0) / 1e6).toFixed(1);
  const reportsDir = path.resolve('reports');
  fs.mkdirSync(reportsDir, { recursive: true });

  const csvHeader = ['Filing Date', 'Company', 'State', 'Industry', 'Amount Sold (USD)', 'Total Offering (USD)', 'Lead Executive', 'Executive Title', 'Verified Domain', 'What They Build', 'Detected Tech Stack', 'LinkedIn', 'SEC Filing URL'];
  const csvRows = [csvHeader.join(','), ...verified.map((x) => [
    x.filingDate, x.company, x.state, x.industry, x.soldUsd, x.offeringUsd || '',
    x.leadExec, x.leadTitle, x.domain, x.whatTheyBuild, x.techStack.join(' | '), x.linkedin, x.secUrl
  ].map(csvCell).join(','))];
  fs.writeFileSync(path.join(reportsDir, 'latest-funded-startups.csv'), csvRows.join('\n') + '\n');

  const mdRows = verified.map((x) => `| ${x.filingDate} | [**${x.company}**](${x.secUrl}) | **${fmtM(x.soldUsd)}** | ${x.state} | ${x.leadExec} (${x.leadTitle}) | [\`${x.domain}\`](https://${x.domain}) | ${x.whatTheyBuild} | ${x.techStack.join(', ') || '-'} |`).join('\n');

  const md = `# Newly Funded Operating Startups — Latest Weekly Sample (${startdt} to ${enddt} · SEC Form D)

> **${verified.length} curated, 100% verified-domain operating startups ($${sumM}M closed in this verified sample)** — updated automatically every Monday from **${totalRawHits} raw SEC EDGAR Form D filings** after stripping **${skippedFunds}+ hedge funds/SPVs, ${skippedTrad}+ banks/miners/breweries, and multi-tranche CIK duplicates**.
>
> Zero blank domain rows. Zero commercial banks or mining shells. Zero personal private emails.

📥 **Download Latest Verified Sample CSV**: [\`latest-funded-startups.csv\`](./latest-funded-startups.csv)

🚀 **Want all ${qualified.length}+ weekly funded startups (plus automatic daily runs in n8n / Clay)?**
Run **[SEC Form D Startup Funding Leads (No-Fund Filter)](https://apify.com/vayneshen/sec-form-d-funding-leads)** on Apify — \`$0.01/qualified startup\` (\`$5/mo\` Apify free tier = **500 startups free/month**).

---

## Verified Operating Startups (${verified.length} / ${qualified.length} Qualified Filings)

| Filed | Startup (SEC Filing) | Raised | State | Lead Exec | Verified Domain | What They Build | Tech Stack |
| :---: | :--- | :---: | :---: | :--- | :--- | :--- | :--- |
${mdRows}

---

## Automate This Pipeline Weekly (Zero Paid API Keys)

1. **Step 1 — Operating Startup Discovery + Website Summary**: [SEC Form D Startup Funding Leads (No-Fund Filter)](https://apify.com/vayneshen/sec-form-d-funding-leads)
2. **Step 2 — Tech Stack, LinkedIn & Pre-Claygent Enrichment**: [B2B Website Contact, Tech Stack & Impressum Enricher](https://apify.com/vayneshen/b2b-domain-contact-tech-enricher)
3. **One-Click Workflows**: Import our free [n8n Workflow JSONs](../templates/) or copy-paste the [Clay HTTP API Recipes](../clay/CLAY_SETUP_GUIDE.md).

*Auto-updated via GitHub Actions on ${new Date().toISOString().slice(0, 10)} from public SEC EDGAR Form D XMLs and public company websites. Contains zero personal private emails.*
`;
  fs.writeFileSync(path.join(reportsDir, 'latest-funded-startups.md'), md);

  const readmePath = path.resolve('README.md');
  if (fs.existsSync(readmePath)) {
    const readme = fs.readFileSync(readmePath, 'utf8');
    const banner = `<!-- WEEKLY_BANNER_START -->\n> 🔥 **Auto-Updated Weekly Sample (${startdt} to ${enddt})**: **[${verified.length} Newly Funded Operating Startups ($${sumM}M closed · 100% verified domains, zero banks/miners/blank rows)](./reports/latest-funded-startups.md)** — pulled from ${totalRawHits} raw SEC EDGAR Form D filings with product summaries, tech stacks & lead executives. 👉 **[Download Sample CSV](./reports/latest-funded-startups.csv)** · 🚀 **[Run All ${qualified.length}+ Startups on Apify ($5/mo free tier)](https://apify.com/vayneshen/sec-form-d-funding-leads)**\n<!-- WEEKLY_BANNER_END -->`;
    if (/<!-- WEEKLY_BANNER_START -->[\s\S]*?<!-- WEEKLY_BANNER_END -->/.test(readme)) {
      fs.writeFileSync(readmePath, readme.replace(/<!-- WEEKLY_BANNER_START -->[\s\S]*?<!-- WEEKLY_BANNER_END -->/, banner));
    }
  }

  console.log(`Updated reports/latest-funded-startups.md with ${verified.length} verified startups ($${sumM}M) out of ${qualified.length} qualified.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
