
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";
const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";

async function fetchRelatedObject(event:any){
  if(event?.data?.object) return event.data.object;
  const rawUrl=event?.related_object?.url;
  if(!rawUrl || !STRIPE_SECRET_KEY) return {};
  const url=String(rawUrl).startsWith("http") ? String(rawUrl) : "https://api.stripe.com" + String(rawUrl);
  const res=await fetch(url,{headers:{authorization:"Bearer "+STRIPE_SECRET_KEY}});
  if(!res.ok){
    const body=await res.text();
    throw new Error("Stripe related object fetch failed: "+res.status+" "+body.slice(0,300));
  }
  return await res.json();
}

function timingSafeEqual(a:string,b:string){
  if(a.length!==b.length)return false;
  let out=0;
  for(let i=0;i<a.length;i++)out|=a.charCodeAt(i)^b.charCodeAt(i);
  return out===0;
}
async function hmacHex(secret:string,payload:string){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function verifyStripe(raw:string,header:string){
  const parts=header.split(",").map(x=>x.trim());
  const ts=parts.find(x=>x.startsWith("t="))?.slice(2);
  const sigs=parts.filter(x=>x.startsWith("v1=")).map(x=>x.slice(3));
  if(!ts||!sigs.length)return false;
  if(Math.abs(Date.now()/1000-Number(ts))>300)return false;
  const expected=await hmacHex(STRIPE_WEBHOOK_SECRET,ts+"."+raw);
  return sigs.some(sig=>timingSafeEqual(sig,expected));
}
function planFrom(value:any):"pro"|"pro_plus"|"ultra"|"free"{
  return ["pro","pro_plus","ultra"].includes(value) ? value : "free";
}

Deno.serve(async(req)=>{
  if(req.method!=="POST")return new Response("method", {status:405});
  if(!STRIPE_WEBHOOK_SECRET)return new Response("webhook secret not configured",{status:503});

  const raw=await req.text();
  const signature=req.headers.get("stripe-signature")||"";
  if(!await verifyStripe(raw,signature))return new Response("invalid signature",{status:400});

  const event=JSON.parse(raw);
  const admin=createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY);

  try{
    const obj=await fetchRelatedObject(event);
    const eventType=String(event?.type||"").replace(/^v1\./,"");

    if(eventType==="checkout.session.completed"){
      if(obj?.metadata?.csp_payment_type==="club_monthly_pass"){
        const passId=String(obj?.metadata?.club_pass_id||"");
        if(!passId)throw new Error("CLUB_PASS_ID_MISSING");

        const {data:pass,error:passError}=await admin
          .from("club_monthly_passes")
          .select("id,amount_cents,currency,payment_status")
          .eq("id",passId)
          .maybeSingle();
        if(passError||!pass)throw new Error("CLUB_PASS_NOT_FOUND");

        if(obj.payment_status==="paid"){
          const amountTotal=Number(obj.amount_total||0);
          const currency=String(obj.currency||"").toUpperCase();
          if(amountTotal!==Number(pass.amount_cents)||currency!==String(pass.currency||"EUR").toUpperCase()){
            throw new Error("CLUB_PASS_PAYMENT_MISMATCH");
          }
          await admin.from("club_monthly_passes").update({
            payment_status:"paid",
            stripe_checkout_session_id:obj.id||null,
            paid_at:new Date().toISOString(),
            updated_at:new Date().toISOString()
          }).eq("id",passId);
        }
        return new Response("ok",{status:200});
      }
      const userId=obj?.metadata?.csp_user_id || obj?.client_reference_id;
      const plan=planFrom(obj?.metadata?.csp_plan);
      const billing=obj?.metadata?.csp_billing||null;
      if(userId){
        await admin.from("stripe_subscriptions").upsert({
          user_id:userId,
          stripe_customer_id:typeof obj.customer==="string"?obj.customer:null,
          stripe_subscription_id:typeof obj.subscription==="string"?obj.subscription:null,
          plan,
          billing_interval:billing,
          status:obj.payment_status==="paid"?"active":"pending",
          promo_applied:["pro","pro_plus","ultra"].includes(plan),
          updated_at:new Date().toISOString()
        },{onConflict:"user_id"});
        if(obj.payment_status==="paid"){
          await admin.from("profiles").update({
            plan,
            plan_source:"stripe",
            plan_updated_at:new Date().toISOString()
          }).eq("id",userId);
        }
      }
    }

    if(eventType==="customer.subscription.updated" || eventType==="customer.subscription.created"){
      const userId=obj?.metadata?.csp_user_id;
      const plan=planFrom(obj?.metadata?.csp_plan);
      const billing=obj?.metadata?.csp_billing||null;
      const status=String(obj?.status||"");
      const active=["active","trialing"].includes(status);
      const shouldDowngrade=["canceled","unpaid","incomplete_expired"].includes(status);
      if(userId){
        await admin.from("stripe_subscriptions").upsert({
          user_id:userId,
          stripe_customer_id:typeof obj.customer==="string"?obj.customer:null,
          stripe_subscription_id:obj.id||null,
          plan: active ? plan : (shouldDowngrade ? "free" : plan),
          billing_interval:billing,
          status,
          current_period_end:obj.current_period_end ? new Date(obj.current_period_end*1000).toISOString() : null,
          cancel_at_period_end:!!obj.cancel_at_period_end,
          promo_applied:["pro","pro_plus","ultra"].includes(plan),
          updated_at:new Date().toISOString()
        },{onConflict:"user_id"});
        if(active || shouldDowngrade){
          await admin.from("profiles").update({
            plan:active?plan:"free",
            plan_source:"stripe",
            plan_updated_at:new Date().toISOString()
          }).eq("id",userId);
        }
      }
    }

    if(eventType==="customer.subscription.deleted"){
      const userId=obj?.metadata?.csp_user_id;
      if(userId){
        await admin.from("stripe_subscriptions").update({
          plan:"free",status:"canceled",cancel_at_period_end:false,updated_at:new Date().toISOString()
        }).eq("user_id",userId);
        await admin.from("profiles").update({
          plan:"free",plan_source:"stripe",plan_updated_at:new Date().toISOString()
        }).eq("id",userId);
      }
    }

    if(eventType==="invoice.payment_failed"){
      const subscriptionId=typeof obj.subscription==="string"?obj.subscription:null;
      if(subscriptionId){
        await admin.from("stripe_subscriptions").update({
          status:"past_due",updated_at:new Date().toISOString()
        }).eq("stripe_subscription_id",subscriptionId);
      }
    }

    if(eventType==="invoice.paid"){
      const subscriptionId=typeof obj.subscription==="string"?obj.subscription:null;
      if(subscriptionId){
        const {data:row}=await admin.from("stripe_subscriptions").select("user_id,plan").eq("stripe_subscription_id",subscriptionId).maybeSingle();
        if(row){
          await admin.from("stripe_subscriptions").update({status:"active",updated_at:new Date().toISOString()}).eq("stripe_subscription_id",subscriptionId);
          await admin.from("profiles").update({plan:row.plan,plan_source:"stripe",plan_updated_at:new Date().toISOString()}).eq("id",row.user_id);
        }
      }
    }

    return new Response("ok",{status:200});
  }catch(e){
    console.error(e);
    return new Response("handler error",{status:500});
  }
});
