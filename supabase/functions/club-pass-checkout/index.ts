
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.57.4";

const SUPABASE_URL=Deno.env.get("SUPABASE_URL")||"";
const SUPABASE_ANON_KEY=Deno.env.get("SUPABASE_ANON_KEY")||"";
const SUPABASE_SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const STRIPE_SECRET_KEY=Deno.env.get("STRIPE_SECRET_KEY")||"";

const CORS={
  "access-control-allow-origin":"https://connectsportspro.com",
  "access-control-allow-headers":"authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods":"POST, OPTIONS",
  "content-type":"application/json"
};

function json(body:unknown,status=200){
  return new Response(JSON.stringify(body),{status,headers:CORS});
}
async function stripePost(path:string,params:URLSearchParams){
  const res=await fetch("https://api.stripe.com/v1/"+path,{
    method:"POST",
    headers:{
      authorization:"Bearer "+STRIPE_SECRET_KEY,
      "content-type":"application/x-www-form-urlencoded"
    },
    body:params.toString()
  });
  const data=await res.json();
  if(!res.ok)throw new Error(data?.error?.message||"Stripe request failed");
  return data;
}
function dateOnlyUTC(value?:string|null){
  if(value&&/^\d{4}-\d{2}-\d{2}$/.test(value)){
    const [y,m,d]=value.split("-").map(Number);
    return new Date(Date.UTC(y,m-1,d));
  }
  const now=new Date();
  return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()));
}
function fmt(d:Date){
  return d.toISOString().slice(0,10);
}
function addCalendarMonth(d:Date){
  const y=d.getUTCFullYear(),m=d.getUTCMonth(),day=d.getUTCDate();
  const max=new Date(Date.UTC(y,m+2,0)).getUTCDate();
  return new Date(Date.UTC(y,m+1,Math.min(day,max)));
}
function nextRange(latestUntil?:string|null){
  const today=dateOnlyUTC();
  let start=today;
  if(latestUntil){
    const last=dateOnlyUTC(latestUntil);
    if(last.getTime()>=today.getTime()){
      start=new Date(last.getTime()+86400000);
    }
  }
  const next=addCalendarMonth(start);
  const end=new Date(next.getTime()-86400000);
  return {from:fmt(start),until:fmt(end)};
}

Deno.serve(async(req)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:CORS});
  if(req.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405);
  if(!SUPABASE_URL||!SUPABASE_ANON_KEY||!SUPABASE_SERVICE_ROLE_KEY||!STRIPE_SECRET_KEY){
    return json({error:"PAYMENT_NOT_CONFIGURED"},503);
  }

  const authHeader=req.headers.get("authorization")||"";
  const token=authHeader.replace(/^Bearer\s+/i,"");
  if(!token)return json({error:"UNAUTHORIZED"},401);

  const authClient=createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{
    global:{headers:{Authorization:"Bearer "+token}}
  });
  const {data:{user},error:userError}=await authClient.auth.getUser(token);
  if(userError||!user)return json({error:"UNAUTHORIZED"},401);

  const body=await req.json().catch(()=>({}));
  if(body?.action==="status"){
    return json({configured:true,liveMode:STRIPE_SECRET_KEY.startsWith("sk_live_")});
  }
  if(body?.action!=="checkout")return json({error:"UNKNOWN_ACTION"},400);

  const customerId=String(body?.customerId||"");
  if(!/^[0-9a-f-]{36}$/i.test(customerId))return json({error:"INVALID_CUSTOMER"},400);

  const admin=createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY);
  const {data:customer,error:customerError}=await admin
    .from("club_customers")
    .select("id,club_id,customer_code,full_name,email,is_active")
    .eq("id",customerId)
    .maybeSingle();
  if(customerError||!customer||!customer.is_active)return json({error:"CUSTOMER_NOT_FOUND"},404);

  const [{data:club},{data:profile}]=await Promise.all([
    admin.from("clubs").select("id,owner_id,name").eq("id",customer.club_id).maybeSingle(),
    admin.from("profiles").select("is_admin").eq("id",user.id).maybeSingle()
  ]);
  if(!club||(club.owner_id!==user.id&&profile?.is_admin!==true)){
    return json({error:"CLUB_ACCESS_DENIED"},403);
  }

  const {data:latest}=await admin
    .from("club_monthly_passes")
    .select("valid_until,amount_cents")
    .eq("customer_id",customer.id)
    .eq("payment_status","paid")
    .order("valid_until",{ascending:false})
    .limit(1)
    .maybeSingle();

  let amountCents=Number(body?.amountCents||0);
  if(!Number.isInteger(amountCents)||amountCents<=0)amountCents=Number(latest?.amount_cents||0);
  if(!Number.isInteger(amountCents)||amountCents<100||amountCents>1000000){
    return json({error:"INVALID_AMOUNT"},400);
  }

  const range=nextRange(latest?.valid_until||null);
  const {data:pass,error:passError}=await admin
    .from("club_monthly_passes")
    .insert({
      club_id:customer.club_id,
      customer_id:customer.id,
      valid_from:range.from,
      valid_until:range.until,
      amount_cents:amountCents,
      currency:"EUR",
      payment_provider:"stripe",
      payment_status:"pending",
      created_by:user.id
    })
    .select("id")
    .single();
  if(passError||!pass)return json({error:"PASS_CREATE_FAILED"},500);

  try{
    const p=new URLSearchParams();
    p.set("mode","payment");
    p.set("success_url","https://connectsportspro.com/clubmanager/permanentky/?stripe=success&session_id={CHECKOUT_SESSION_ID}");
    p.set("cancel_url","https://connectsportspro.com/clubmanager/permanentky/?stripe=cancelled");
    p.set("line_items[0][price_data][currency]","eur");
    p.set("line_items[0][price_data][unit_amount]",String(amountCents));
    p.set("line_items[0][price_data][product_data][name]","Mesačná permanentka");
    p.set("line_items[0][price_data][product_data][description]",String(customer.customer_code)+" · "+String(customer.full_name).slice(0,80));
    p.set("line_items[0][quantity]","1");
    p.set("client_reference_id",pass.id);
    p.set("metadata[csp_payment_type]","club_monthly_pass");
    p.set("metadata[club_id]",customer.club_id);
    p.set("metadata[club_customer_id]",customer.id);
    p.set("metadata[club_pass_id]",pass.id);
    p.set("metadata[initiated_by]",user.id);
    p.set("payment_intent_data[metadata][csp_payment_type]","club_monthly_pass");
    p.set("payment_intent_data[metadata][club_pass_id]",pass.id);
    if(customer.email)p.set("customer_email",customer.email);

    const session=await stripePost("checkout/sessions",p);
    await admin.from("club_monthly_passes")
      .update({stripe_checkout_session_id:session.id,updated_at:new Date().toISOString()})
      .eq("id",pass.id);
    return json({
      url:session.url,
      passId:pass.id,
      validFrom:range.from,
      validUntil:range.until,
      amountCents
    });
  }catch(e){
    await admin.from("club_monthly_passes")
      .update({payment_status:"failed",updated_at:new Date().toISOString()})
      .eq("id",pass.id);
    console.error(e);
    return json({error:String((e as Error)?.message||e||"STRIPE_ERROR")},500);
  }
});
