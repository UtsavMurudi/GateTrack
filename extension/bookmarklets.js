import { gateGrindApiCore } from './gategrind-api-core.js';

/**
 * GATE Command Center — Permanent One-Click Bookmarklet (Zen Browser / Firefox / Chrome)
 *
 * Exports a self-contained `javascript:` URL for The GATE Grind (thegategrind.online):
 *   - Uses the session already in that tab's localStorage to call same-origin /api/* endpoints
 *   - Never reads passwords, OTPs, cookies, or sends tokens to localhost
 *   - POSTs normalized progress to http://127.0.0.1:3001/api/sync/preview/gategrind
 *   - Automatic clipboard JSON copy + on-page Download JSON fallback when localhost is unreachable
 */

export const DEFAULT_API_BASE = 'http://127.0.0.1:3001';

function buildGateGrindBookmarkletCode(apiBase = DEFAULT_API_BASE) {
  const endpoint = `${apiBase.replace(/\/+$/, '')}/api/sync/preview/gategrind`;
  const coreSource = gateGrindApiCore.toString();
  return `(function(){var E='${endpoint}',core=(${coreSource}),cp=function(j){return(navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(j):Promise.reject()).catch(function(){var a=document.createElement('textarea');a.value=j;a.style.position='fixed';a.style.top='-9999px';document.body.appendChild(a);a.select();var o=document.execCommand('copy');a.remove();return o?true:Promise.reject()})},dl=function(j){var b=new Blob([j],{type:'application/json'}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download='gcc-gategrind-sync-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},1e3)},toast=function(msg,j,ok){var d=document.getElementById('gcc-bm-toast');if(d)d.remove();d=document.createElement('div');d.id='gcc-bm-toast';d.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:12px 14px;border-radius:8px;background:#161b22;color:#eef2f6;border:1px solid '+(ok?'#8fd950':'#f3a833')+';box-shadow:0 12px 30px rgba(0,0,0,.6);font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace';var p=document.createElement('div');p.textContent='GCC-28 - '+msg;d.appendChild(p);if(j){var r=document.createElement('div');r.style.cssText='display:flex;gap:8px;margin-top:8px';var b1=document.createElement('button');b1.textContent='Copy JSON';b1.style.cssText='cursor:pointer;padding:4px 8px;border-radius:4px;border:1px solid #4fa6ff;background:#0d1116;color:#eef2f6;font:inherit';b1.onclick=function(){cp(j).then(function(){b1.textContent='Copied!'})};var b2=document.createElement('button');b2.textContent='Download';b2.style.cssText='cursor:pointer;padding:4px 8px;border-radius:4px;border:1px solid #f3a833;background:#0d1116;color:#eef2f6;font:inherit';b2.onclick=function(){dl(j)};var b3=document.createElement('button');b3.textContent='x';b3.style.cssText='cursor:pointer;margin-left:auto;padding:2px 7px;border-radius:4px;border:1px solid #4a5360;background:transparent;color:#9aa4b2;font:inherit';b3.onclick=function(){d.remove()};r.appendChild(b1);r.appendChild(b2);r.appendChild(b3);d.appendChild(r)}document.body.appendChild(d);if(ok)setTimeout(function(){if(d.parentNode)d.remove()},8e3)};core(window).then(function(P){var J=JSON.stringify(P,null,2);return fetch(E,{method:'POST',headers:{'Content-Type':'application/json'},body:J}).then(function(r){return r.text().then(function(t){var e=null;try{e=t?JSON.parse(t):null}catch(x){}if(!r.ok)throw new Error((e&&e.error)||('HTTP '+r.status));return e})}).then(function(d){var c=(d&&d.counts)||{};toast('GATE Grind sent ('+(P.totals.pyqSolved||0)+'/'+(P.totals.pyqTotal||0)+' PYQs, '+((P.lists&&P.lists.length)||0)+' lists). Open GCC to preview [ +'+(c.added||0)+' ~'+(c.updated||0)+' ='+(c.kept||0)+' ].',J,true)}).catch(function(err){cp(J).then(function(){toast('Localhost blocked/rejected ('+(err&&err.message?err.message:err)+') - GATE Grind JSON copied to clipboard!',J,false)}).catch(function(){toast('Localhost blocked/rejected ('+(err&&err.message?err.message:err)+') - click Copy JSON or Download below.',J,false)})})}).catch(function(err){toast('GATE Grind sync failed: '+(err&&err.message?err.message:err),null,false)})})();`;
}

export function toBookmarkletUrl(sourceCode) {
  return `javascript:${encodeURIComponent(sourceCode)}`;
}

export const GATEGRIND_BOOKMARKLET_SOURCE = buildGateGrindBookmarkletCode(DEFAULT_API_BASE);
export const GATEGRIND_BOOKMARKLET_URL = toBookmarkletUrl(GATEGRIND_BOOKMARKLET_SOURCE);

export const BOOKMARKLETS = [
  {
    id: 'gategrind',
    name: 'GCC Sync · GATE Grind',
    hostPattern: 'thegategrind.online',
    endpoint: '/api/sync/preview/gategrind',
    description:
      'Fetches authenticated GATE Grind API progress from the logged-in tab (normalized data only; token never leaves site localStorage).',
    code: GATEGRIND_BOOKMARKLET_SOURCE,
    url: GATEGRIND_BOOKMARKLET_URL,
  },
];

export function getBookmarkletSnippet(_kind = 'gategrind', apiBase = DEFAULT_API_BASE) {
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
