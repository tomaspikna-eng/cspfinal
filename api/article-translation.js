const PROJECT_ID = 'connectsportpro';
const PROJECT_NUMBER = '36251906942';
const POOL_ID = 'vercel';
const PROVIDER_ID = 'vercel';
const SERVICE_ACCOUNT = 'csp-translation@connectsportpro.iam.gserviceaccount.com';
const CLOUD_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const SUPABASE_URL = 'https://lcmoykaqvvfybtobhtqg.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_h3_yK3K_GUahLdz13dDWDg_PzxGE6xR';
const MAX_ITEMS = 60;
const MAX_ITEM_CODE_POINTS = 2000;
const MAX_REQUEST_CODE_POINTS = 28000;
const REQUEST_TIMEOUT_MS = 12000;

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function getOidcToken(req) {
  const header = req.headers['x-vercel-oidc-token'];
  if (Array.isArray(header)) return header[0] || '';
  return header || process.env.VERCEL_OIDC_TOKEN || '';
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getGoogleAccessToken(vercelOidcToken) {
  const audience =
    `//iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/` +
    `workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}`;

  const stsBody = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    audience,
    scope: CLOUD_SCOPE,
    requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    subject_token: vercelOidcToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
  });

  const stsResponse = await fetchWithTimeout('https://sts.googleapis.com/v1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: stsBody,
  });

  const sts = await stsResponse.json();
  if (!stsResponse.ok || !sts.access_token) {
    throw new Error(
      `Google STS failed: ${sts.error_description || sts.error || stsResponse.status}`
    );
  }

  const impersonationUrl =
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/` +
    `${encodeURIComponent(SERVICE_ACCOUNT)}:generateAccessToken`;

  const impersonationResponse = await fetchWithTimeout(impersonationUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sts.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      scope: [CLOUD_SCOPE],
      lifetime: '3600s',
    }),
  });

  const impersonated = await impersonationResponse.json();
  if (!impersonationResponse.ok || !impersonated.accessToken) {
    throw new Error(
      `Service account impersonation failed: ` +
      `${impersonated.error?.message || impersonationResponse.status}`
    );
  }

  return impersonated.accessToken;
}


const LANGS = new Set(['cs','en','de','pl','ru','hu']);
const translationUrl = 'https://translation.googleapis.com/v3/projects/'+PROJECT_ID+'/locations/global:translateText';

async function getPublishedArticle(slug) {
  const params = new URLSearchParams({
    select:'id,slug,title,excerpt,content,updated_at',
    slug:'eq.'+slug,status:'eq.published',limit:'1',
  });
  const result = await fetchWithTimeout(SUPABASE_URL+'/rest/v1/articles?'+params, {
    headers:{apikey:SUPABASE_PUBLISHABLE_KEY},
  });
  if(!result.ok) throw new Error('Article lookup failed ('+result.status+')');
  const rows=await result.json();
  return rows[0]||null;
}
async function cacheRequest(article, lang, action, lease=null, payload=null) {
  const result=await fetchWithTimeout(SUPABASE_URL+'/rest/v1/rpc/magazine_translation_cache',{
    method:'POST',headers:{apikey:SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({p_secret:process.env.MAGAZINE_TRANSLATION_CACHE_TOKEN,
      p_action:action,p_article_id:article.id,p_language:lang,p_source_version:article.updated_at,
      p_lease:lease,p_payload:payload})
  });
  if(!result.ok) throw new Error('Article cache failed ('+result.status+')');
  return result.json();
}
// Keep the structured content and media URLs intact. Translate only display text.
// Split plain text on line breaks and long lines at word boundaries.
function translationPlan(article) {
  const output={title:String(article.title||''),excerpt:String(article.excerpt||''),content:String(article.content||'')};
  let parsed=null;
  try { const p=JSON.parse(output.content); if(p?.format==='csp-blocks'&&Array.isArray(p.blocks)) parsed=p; } catch {}
  const fields=[];
  const unique=new Map();
  function add(obj,key) {
    if(typeof obj[key]!=='string'||!obj[key]) return;
    const pieces=[];
    function append(text) {
      // Preserve URLs verbatim, including URLs embedded in a sentence.
      for(const token of text.split(/((?:https?:\/\/|mailto:|www\.)[^\s<>]+)/giu)) {
        const match=token.match(/^(\s*)(.*?)(\s*)$/su);
        if(!match||!/\p{L}/u.test(match[2])||/^(https?:\/\/|mailto:|www\.)/iu.test(match[2])) {
          pieces.push({literal:token}); continue;
        }
        const source=match[2];
        if(!unique.has(source)) unique.set(source,{source,translated:source});
        pieces.push({prefix:match[1],suffix:match[3],entry:unique.get(source)});
      }
    }
    for(const line of obj[key].split(/(\r?\n)/)) {
      if(/^\s*$/u.test(line)){pieces.push({literal:line});continue;}
      const chars=Array.from(line);
      while(chars.length>1800){
        let n=1800;
        while(n>1200&&!/\s/u.test(chars[n-1]))n--;
        if(n===1200)n=1800;
        append(chars.splice(0,n).join(''));
      }
      append(chars.join(''));
    }
    fields.push({obj,key,pieces});
  }
  add(output,'title');add(output,'excerpt');
  if(parsed){
    for(const block of parsed.blocks){
      if(!block||typeof block!=='object')continue;
      if(block.type==='image')add(block,'caption');
      else if(block.type==='gallery'){
        for(const im of Array.isArray(block.images)?block.images:[]) if(im&&typeof im==='object')add(im,'caption');
      }else add(block,'text');
    }
  }else add(output,'content');
  return {entries:[...unique.values()],finish(){
    for(const field of fields) field.obj[field.key]=field.pieces.map(p=>p.literal??(p.prefix+p.entry.translated+p.suffix)).join('');
    if(parsed)output.content=JSON.stringify(parsed);
    return output;
  }};
}
async function translateArticle(article,lang,req){
  const plan=translationPlan(article);
  if(!plan.entries.length)return plan.finish();
  const oidc=getOidcToken(req);
  if(!oidc)throw new Error('Missing translation identity');
  const token=await getGoogleAccessToken(oidc);
  let i=0;
  while(i<plan.entries.length){
    const batch=[];let total=0;
    while(i<plan.entries.length&&batch.length<MAX_ITEMS){
      const entry=plan.entries[i],len=Array.from(entry.source).length;
      if(batch.length&&total+len>MAX_REQUEST_CODE_POINTS)break;
      batch.push(entry);total+=len;i++;
    }
    const result=await fetchWithTimeout(translationUrl,{
      method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json; charset=utf-8'},
      body:JSON.stringify({contents:batch.map(x=>x.source),sourceLanguageCode:'sk',targetLanguageCode:lang,mimeType:'text/plain'})
    });
    const data=await result.json();
    if(!result.ok||!Array.isArray(data.translations)||data.translations.length!==batch.length)
      throw new Error('Cloud translation failed ('+result.status+')');
    batch.forEach((entry,index)=>{
      const translated=data.translations[index]?.translatedText;
      if(typeof translated!=='string'||!translated.trim())throw new Error('Incomplete article translation');
      entry.translated=lang==='en'?translated.replace(/\bspider\b/gi,'bracket'):translated;
    });
  }
  return plan.finish();
}
export default async function handler(req,res) {
  if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed'});}
  const {slug,lang}=req.query||{};
  if(typeof slug!=='string'||!(/^[a-z0-9][a-z0-9-]{0,199}$/).test(slug)||!LANGS.has(lang))
    return sendJson(res,400,{error:'Invalid article or language'});
  if(!process.env.MAGAZINE_TRANSLATION_CACHE_TOKEN)return sendJson(res,503,{error:'Translation unavailable'});
  let article,lease;
  try{
    article=await getPublishedArticle(slug);
    if(!article)return sendJson(res,404,{error:'Article not found'});
    const claim=await cacheRequest(article,lang,'claim');
    if(claim.status==='ready')return sendJson(res,200,{...claim.payload,language:lang,version:article.updated_at});
    if(claim.status==='busy'){res.setHeader('Retry-After','2');return sendJson(res,202,{status:'pending'});}
    if(claim.status==='quota'||claim.status==='retry_later')return sendJson(res,429,{error:'Translation temporarily unavailable'});
    if(claim.status!=='claimed'||!claim.lease)return sendJson(res,503,{error:'Translation unavailable'});
    lease=claim.lease;
    const payload=await translateArticle(article,lang,req);
    const saved=await cacheRequest(article,lang,'complete',lease,payload);
    if(saved.status!=='ready')throw new Error('Article changed while translating');
    lease=null;
    return sendJson(res,200,{...saved.payload,language:lang,version:article.updated_at});
  }catch(error){
    if(article&&lease)try{await cacheRequest(article,lang,'fail',lease);}catch{}
    console.error('[api/article-translation]',error.message);
    return sendJson(res,503,{error:'Translation temporarily unavailable'});
  }
}
