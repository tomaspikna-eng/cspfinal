const SUPABASE_URL='https://lcmoykaqvvfybtobhtqg.supabase.co';
const SUPABASE_ANON_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXAiLCJyZWYiOiJsY21veWthcXZ2ZnlidG9iaHRxZyIsInJvbGUiOiJhbm9uIiwiaWF0IjoxNzgzMTY3NDg1LCJleHAiOjIwOTg3NDM0ODV9.l4-t_EgXOQh_3PjfracM-ECvrky58CP44LGwBgI9TDA';

export const config={api:{bodyParser:false}};

function readBody(req){
  return new Promise((resolve,reject)=>{
    const chunks=[];
    let size=0;
    req.on('data',chunk=>{
      size+=chunk.length;
      if(size>5*1024*1024){
        reject(Object.assign(new Error('File too large'),{statusCode:413}));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end',()=>resolve(Buffer.concat(chunks)));
    req.on('error',reject);
  });
}

export default async function handler(req,res){
  if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});

  const auth=String(req.headers.authorization||'');
  if(!auth.startsWith('Bearer ')) return res.status(401).json({error:'Chýba prihlásenie.'});

  const path=String(req.query.path||'');
  if(!/^editor\/[a-zA-Z0-9._-]+$/.test(path)) return res.status(400).json({error:'Neplatná cesta obrázka.'});

  const contentType=String(req.headers['content-type']||'application/octet-stream').split(';')[0].trim();
  const allowed=new Set(['image/jpeg','image/png','image/webp','image/gif']);
  if(!allowed.has(contentType)) return res.status(415).json({error:'Nepodporovaný typ obrázka.'});

  try{
    const body=await readBody(req);
    if(!body.length) return res.status(400).json({error:'Prázdny súbor.'});

    const upstream=await fetch(SUPABASE_URL+'/storage/v1/object/article-covers/'+encodeURI(path),{
      method:'POST',
      headers:{
        apikey:SUPABASE_ANON_KEY,
        Authorization:auth,
        'Content-Type':contentType,
        'x-upsert':'false'
      },
      body
    });

    const responseText=await upstream.text();
    if(!upstream.ok){
      let detail='Upload zlyhal.';
      try{ detail=JSON.parse(responseText)?.message||detail; }catch(_){}
      return res.status(upstream.status).json({error:detail});
    }

    return res.status(200).json({
      path,
      publicUrl:SUPABASE_URL+'/storage/v1/object/public/article-covers/'+path
    });
  }catch(error){
    return res.status(error?.statusCode||500).json({
      error:error?.statusCode===413?'Obrázok je príliš veľký (max 5MB).':'Upload zlyhal.'
    });
  }
}
