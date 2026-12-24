import { gateGrindApiCore } from './gategrind-api-core.js';

/**
 * GATE Command Center — Permanent One-Click Bookmarklets (Zen Browser / Firefox / Chrome)
 *
 * Exports self-contained `javascript:` URLs for Physics Wallah (pw.live) and
 * The GATE Grind (thegategrind.online) with:
 *   - Resilient multi-strategy semantic extraction (zero brittle CSS class selectors)
 *   - Zero credential, password, OTP, cookie, or auth token access
 *   - POST to http://127.0.0.1:3001/api/sync/preview/{pw|gategrind}
 *   - Automatic clipboard JSON copy + on-page Download JSON fallback when localhost
 *     is unreachable or blocked by CSP / mixed-content rules.
 *
 * Note: SettingsView.tsx can import `BOOKMARKLETS` or call `getBookmarkletSnippet()`
 * directly to display copyable / drag-to-toolbar links.
 */

export const DEFAULT_API_BASE = 'http://127.0.0.1:3001';

function buildPwBookmarkletCode(apiBase = DEFAULT_API_BASE) {
  const endpoint = `${apiBase.replace(/\/+$/, '')}/api/sync/preview/pw`;
  // Minified single-line IIFE — strictly read-only, no credentials/cookies/storage.
  return `(function(){var E='${endpoint}',nt=function(s){return String(s||'').replace(/\\s+/g,' ').trim()},pd=function(t){t=nt(t);var m=t.match(/\\b(\\d{1,2}):([0-5]\\d):([0-5]\\d)\\b/);if(m)return{m:+m[1]*60+ +m[2]+Math.round(+m[3]/60),r:m[0]};m=t.match(/\\b(\\d+(?:\\.\\d+)?)\\s*(?:h|hr|hrs|hours?)\\s*(?:(\\d{1,2})\\s*(?:m|min|mins|minutes?))?\\b/i);if(m){var v=Math.round(+m[1]*60+(m[2]?+m[2]:0));if(v>=5&&v<=720)return{m:v,r:m[0].trim()}}m=t.match(/\\b(\\d{1,3})\\s*(?:m|min|mins|minutes?)\\b/i);if(m&&+m[1]>=5&&+m[1]<=600)return{m:+m[1],r:m[0].trim()};if(!/\\b(?:am|pm|ist|utc)\\b/i.test(t)){m=t.match(/(?:^|[\\s(\\[|·-])(\\d{1,3}):([0-5]\\d)(?=$|[\\s)\\]|·-])/);if(m&&+m[1]>=1&&+m[1]<=300)return{m:+m[1]+Math.round(+m[2]/60),r:m[1]+':'+m[2]}}return null},cp=function(j){return(navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(j):Promise.reject()).catch(function(){var a=document.createElement('textarea');a.value=j;a.style.position='fixed';a.style.top='-9999px';document.body.appendChild(a);a.select();var o=document.execCommand('copy');a.remove();return o?true:Promise.reject()})},dl=function(j){var b=new Blob([j],{type:'application/json'}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download='gcc-pw-sync-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},1e3)},toast=function(msg,j,ok){var d=document.getElementById('gcc-bm-toast');if(d)d.remove();d=document.createElement('div');d.id='gcc-bm-toast';d.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:340px;padding:12px 14px;border-radius:8px;background:#161b22;color:#eef2f6;border:1px solid '+(ok?'#8fd950':'#f3a833')+';box-shadow:0 12px 30px rgba(0,0,0,.6);font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace';var p=document.createElement('div');p.textContent='GCC-28 · '+msg;d.appendChild(p);if(j){var r=document.createElement('div');r.style.cssText='display:flex;gap:8px;margin-top:8px';var b1=document.createElement('button');b1.textContent='Copy JSON';b1.style.cssText='cursor:pointer;padding:4px 8px;border-radius:4px;border:1px solid #4fa6ff;background:#0d1116;color:#eef2f6;font:inherit';b1.onclick=function(){cp(j).then(function(){b1.textContent='Copied!'})};var b2=document.createElement('button');b2.textContent='Download';b2.style.cssText='cursor:pointer;padding:4px 8px;border-radius:4px;border:1px solid #f3a833;background:#0d1116;color:#eef2f6;font:inherit';b2.onclick=function(){dl(j)};var b3=document.createElement('button');b3.textContent='×';b3.style.cssText='cursor:pointer;margin-left:auto;padding:2px 7px;border-radius:4px;border:1px solid #4a5360;background:transparent;color:#9aa4b2;font:inherit';b3.onclick=function(){d.remove()};r.appendChild(b1);r.appendChild(b2);r.appendChild(b3);d.appendChild(r)}document.body.appendChild(d);if(ok)setTimeout(function(){if(d.parentNode)d.remove()},6e3)};if(typeof window.__GCC_EXTRACT_PW__==='function'){var P=window.__GCC_EXTRACT_PW__()}else{var h1=document.querySelector('h1,[role=heading][aria-level="1"],h2'),sn=nt(h1&&h1.textContent)||nt(document.title.split(/[|\\-–]/)[0])||'PW Imported Subject',chMap={},dpps=[],notes=[],seen={},cur='General Lectures',root=document.querySelector('main,[role=main]')||document.body,els=root.querySelectorAll('h2,h3,h4,summary,li,tr,a[href],[role=listitem]');for(var i=0;i<els.length;i++){var el=els[i];if(el.closest('form,input,textarea,[hidden],[aria-hidden="true"]'))continue;var tag=el.tagName;if(/^H[2-4]$/.test(tag)||tag==='SUMMARY'){var ht=nt(el.textContent);if(ht.length>=3&&ht.length<=100&&!pd(ht))cur=ht;continue}if(el.querySelectorAll('li,tr,[role=listitem]').length>1)continue;var t=nt(el.textContent);if(t.length<4||t.length>360)continue;var a=tag==='A'?el:el.querySelector('a[href]'),hr=a&&a.href&&!/^javascript:/i.test(a.getAttribute('href')||'')?a.href:void 0,d=pd(t),isD=/\\b(?:dpp|daily\\s*practice|practice\\s*sheet|quiz|assignment|worksheet)\\b/i.test(t),isN=/\\b(?:notes?|handwritten|slides?|pdf|handout)\\b/i.test(t)||(hr&&/\\.pdf(?:$|\\?)/i.test(hr)),ct=nt(d?t.replace(d.r,' '):t).replace(/\\b(?:watch|play|download|completed|watched|live|recorded)\\b/gi,' ').slice(0,150);if(ct.length<3)continue;var k=cur+'|'+ct.toLowerCase()+'|'+(d?d.m:0);if(seen[k])continue;seen[k]=1;if(isD&&!d)dpps.push({title:ct,url:hr,chapterTag:cur,notes:hr});else if(isN&&!d)notes.push({title:ct,url:hr,chapterTag:cur});else if(d||/\\b(?:lecture|lec|class|session|lesson)\\s*#?\\d*/i.test(t)){if(!chMap[cur])chMap[cur]=[];chMap[cur].push({title:ct,order:chMap[cur].length+1,durationMinutes:d?d.m:void 0,durationText:d?d.r:void 0,url:hr,completed:/\\b(?:completed|watched|100\\s*%)\\b/i.test(t)})}}var chs=[],lc=0,lm=0;Object.keys(chMap).forEach(function(k,idx){var ls=chMap[k];chs.push({title:k,order:idx+1,lectures:ls});lc+=ls.length;ls.forEach(function(x){lm+=x.durationMinutes||0})});var ts=new Date().toISOString();P={source:'pw.live',capturedAt:ts,extractedAt:ts,url:location.href,pageTitle:nt(document.title),strategy:'bookmarklet-semantic',subjects:[{name:sn,chapters:chs,dpps:dpps,notes:notes}],stats:{subjects:1,chapters:chs.length,lectures:lc,totalLectureMinutes:lm,dpps:dpps.length,notes:notes.length},warnings:lc+dpps.length+notes.length===0?['No lectures/DPPs detected; expand chapters and retry.']:[]}}var J=JSON.stringify(P,null,2);fetch(E,{method:'POST',headers:{'Content-Type':'application/json'},body:J}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);toast('PW sync sent ('+P.stats.lectures+' lec, '+P.stats.dpps+' DPP). Open GCC to preview.',J,true)}).catch(function(){cp(J).then(function(){toast('Localhost blocked/offline — PW JSON copied to clipboard! Paste in Sync Preview.',J,false)}).catch(function(){toast('Localhost blocked/offline — click Copy JSON or Download below.',J,false)})})})();`;
}

function buildGateGrindBookmarkletCode(apiBase = DEFAULT_API_BASE) {
  const endpoint = `${apiBase.replace(/\/+$/, '')}/api/sync/preview/gategrind`;
  const coreSource = gateGrindApiCore.toString();
  // Self-contained bookmarklet: runs inside the logged-in GATE Grind tab, calls the site's
  // own authenticated /api/* endpoints, and POSTs only normalized progress to localhost.
  // The session token is read from the site's localStorage inside the core and never included.
  return `(function(){var E='${endpoint}',core=(${coreSource}),cp=function(j){return(navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(j):Promise.reject()).catch(function(){var a=document.createElement('textarea');a.value=j;a.style.position='fixed';a.style.top='-9999px';document.body.appendChild(a);a.select();var o=document.execCommand('copy');a.remove();return o?true:Promise.reject()})},dl=function(j){var b=new Blob([j],{type:'application/json'}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download='gcc-gategrind-sync-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},1e3)},toast=function(msg,j,ok){var d=document.getElementById('gcc-bm-toast');if(d)d.remove();d=document.createElement('div');d.id='gcc-bm-toast';d.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:12px 14px;border-radius:8px;background:#161b22;color:#eef2f6;border:1px solid '+(ok?'#8fd950':'#f3a833')+';box-shadow:0 12px 30px rgba(0,0,0,.6);font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace';var p=document.createElement('div');p.textContent='GCC-28 - '+msg;d.appendChild(p);if(j){var r=document.createElement('div');r.style.cssText='display:flex;gap:8px;margin-top:8px';var b1=document.createElement('button');b1.textContent='Copy JSON';b1.style.cssText='cursor:pointer;padding:4px 8px;border-radius:4px;border:1px solid #4fa6ff;background:#0d1116;color:#eef2f6;font:inherit';b1.onclick=function(){cp(j).then(function(){b1.textContent='Copied!'})};var b2=document.createElement('button');b2.textContent='Download';b2.style.cssText='cursor:pointer;padding:4px 8px;border-radius:4px;border:1px solid #f3a833;background:#0d1116;color:#eef2f6;font:inherit';b2.onclick=function(){dl(j)};var b3=document.createElement('button');b3.textContent='x';b3.style.cssText='cursor:pointer;margin-left:auto;padding:2px 7px;border-radius:4px;border:1px solid #4a5360;background:transparent;color:#9aa4b2;font:inherit';b3.onclick=function(){d.remove()};r.appendChild(b1);r.appendChild(b2);r.appendChild(b3);d.appendChild(r)}document.body.appendChild(d);if(ok)setTimeout(function(){if(d.parentNode)d.remove()},8e3)};core(window).then(function(P){var J=JSON.stringify(P,null,2);return fetch(E,{method:'POST',headers:{'Content-Type':'application/json'},body:J}).then(function(r){return r.text().then(function(t){var e=null;try{e=t?JSON.parse(t):null}catch(x){}if(!r.ok)throw new Error((e&&e.error)||('HTTP '+r.status));return e})}).then(function(d){var c=(d&&d.counts)||{};toast('GATE Grind sent ('+(P.totals.pyqSolved||0)+'/'+(P.totals.pyqTotal||0)+' PYQs, '+((P.lists&&P.lists.length)||0)+' lists). Open GCC to preview [ +'+(c.added||0)+' ~'+(c.updated||0)+' ='+(c.kept||0)+' ].',J,true)}).catch(function(err){cp(J).then(function(){toast('Localhost blocked/rejected ('+(err&&err.message?err.message:err)+') - GATE Grind JSON copied to clipboard!',J,false)}).catch(function(){toast('Localhost blocked/rejected ('+(err&&err.message?err.message:err)+') - click Copy JSON or Download below.',J,false)})})}).catch(function(err){toast('GATE Grind sync failed: '+(err&&err.message?err.message:err),null,false)})})();`;
}

export function toBookmarkletUrl(sourceCode) {
  return `javascript:${encodeURIComponent(sourceCode)}`;
}

export const PW_BOOKMARKLET_SOURCE = buildPwBookmarkletCode(DEFAULT_API_BASE);
export const GATEGRIND_BOOKMARKLET_SOURCE = buildGateGrindBookmarkletCode(DEFAULT_API_BASE);

export const PW_BOOKMARKLET_URL = toBookmarkletUrl(PW_BOOKMARKLET_SOURCE);
export const GATEGRIND_BOOKMARKLET_URL = toBookmarkletUrl(GATEGRIND_BOOKMARKLET_SOURCE);

export const BOOKMARKLETS = [
  {
    id: 'pw',
    name: 'GCC Sync · Physics Wallah',
    hostPattern: 'pw.live',
    endpoint: '/api/sync/preview/pw',
    description:
      'Extracts visible headings, chapters, lecture durations, DPPs & notes links from pw.live with POST + automatic clipboard/download fallback.',
    code: PW_BOOKMARKLET_SOURCE,
    url: PW_BOOKMARKLET_URL,
  },
  {
    id: 'gategrind',
    name: 'GCC Sync · GATE Grind',
    hostPattern: 'thegategrind.online',
    endpoint: '/api/sync/preview/gategrind',
    description: 'Fetches authenticated GATE Grind API progress from the logged-in tab (normalized data only; token never leaves site localStorage).',
    code: GATEGRIND_BOOKMARKLET_SOURCE,
    url: GATEGRIND_BOOKMARKLET_URL,
  },
];

export function getBookmarkletSnippet(kind, apiBase = DEFAULT_API_BASE) {
  if (kind === 'pw') {
    const code = buildPwBookmarkletCode(apiBase);
    return {
      id: 'pw',
      name: 'GCC Sync · Physics Wallah',
      hostPattern: 'pw.live',
      endpoint: '/api/sync/preview/pw',
      code,
      url: toBookmarkletUrl(code),
    };
  }
  const code = buildGateGrindBookmarkletCode(apiBase);
  return {
    id: 'gategrind',
    name: 'GCC Sync · GATE Grind',
    hostPattern: 'thegategrind.online',
    endpoint: '/api/sync/preview/gategrind',
    code,
    url: toBookmarkletUrl(code),
  };
}
