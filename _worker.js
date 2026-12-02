// بک‌اند رایگان سفارش‌ها برای Cloudflare Pages (حالت _worker.js + KV)
// نیازها: KV با نام اتصال ORDERS و متغیر محرمانه ADMIN_KEY
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS','Access-Control-Allow-Headers':'X-Admin-Key, Content-Type','Access-Control-Max-Age':'86400'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{...CORS,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const MAX_BODY=1.5*1024*1024,MAX_IMG=400000,MAX_IMGS=3,RATE_MAX=10,PAGE=25;
const FA={'۰':0,'۱':1,'۲':2,'۳':3,'۴':4,'۵':5,'۶':6,'۷':7,'۸':8,'۹':9,'٠':0,'١':1,'٢':2,'٣':3,'٤':4,'٥':5,'٦':6,'٧':7,'٨':8,'٩':9};
const en=s=>String(s).replace(/[۰-۹٠-٩]/g,c=>FA[c]);
const clean=(s,max)=>typeof s==='string'?s.replace(/<[^>]*>/g,'').replace(/[<>]/g,'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').trim().slice(0,max):'';
const bad=m=>{const e=new Error(m);e.status=400;return e};
function validate(b){
  if(!b||typeof b!=='object'||Array.isArray(b))throw bad('بدنه نامعتبر');
  const name=clean(b.name,100);if(!name)throw bad('نام لازم است');
  const phone=en(typeof b.phone==='string'?b.phone:'').replace(/[\s\-]/g,'');if(!/^09\d{9}$/.test(phone))throw bad('شماره تماس نامعتبر');
  if(b.g!=='z'&&b.g!=='m')throw bad('گروه نامعتبر');
  const m=clean(b.m,40);if(!m)throw bad('مدل لازم است');
  const s=clean(b.s,40),f=[];
  if(b.f!==undefined){if(!Array.isArray(b.f)||b.f.length>40)throw bad('اندازه‌ها نامعتبر');
    for(const p of b.f){if(!Array.isArray(p)||p.length<2||typeof p[0]!=='string')throw bad('اندازه نامعتبر');
      const v=en(String(p[1])).replace('٫','.').replace(',','.').trim();
      if(!/^\d{1,4}(\.\d{1,2})?$/.test(v))throw bad('مقدار اندازه نامعتبر');
      f.push([clean(p[0],40),v])}}
  const qty=b.qty===undefined?1:Number(b.qty);if(!Number.isInteger(qty)||qty<1||qty>999)throw bad('تعداد نامعتبر');
  const imgs=b.imgs===undefined?[]:b.imgs;
  if(!Array.isArray(imgs)||imgs.length>MAX_IMGS)throw bad('حداکثر ۳ عکس');
  for(const i of imgs){if(typeof i!=='string'||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(i))throw bad('عکس نامعتبر');if(i.length>MAX_IMG)throw bad('عکس بزرگ است')}
  const rnd=[...crypto.getRandomValues(new Uint8Array(4))].map(x=>(x%36).toString(36)).join('');
  return{id:'o'+Date.now().toString(36)+rnd,t:new Date().toISOString(),name,phone,g:b.g,m,s,f,color:clean(b.color,40),fabric:clean(b.fabric,60),qty,note:clean(b.note,1000),imgs};
}
async function isAdmin(request,env){
  const k=request.headers.get('X-Admin-Key')||'',enc=new TextEncoder();
  const [a,b]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(k)),crypto.subtle.digest('SHA-256',enc.encode(env.ADMIN_KEY))]);
  const x=new Uint8Array(a),y=new Uint8Array(b);let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0}
async function allKeys(env){const out=[];let cursor;do{const r=await env.ORDERS.list({prefix:'o:',cursor});r.keys.forEach(k=>out.push(k.name));cursor=r.list_complete?undefined:r.cursor}while(cursor);return out.sort()}
async function handle({request,env}){
  try{
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:CORS});
    const u=new URL(request.url),p=u.pathname.replace(/\/+$/,'');
    if(p==='/api/health')return J({ok:true});
    if(!env.ORDERS)return J({ok:false,error:'KV با نام ORDERS به پروژه وصل نشده است'},500);
    if(p==='/api/orders'&&request.method==='POST'){
      const len=+request.headers.get('content-length')||0;if(len>MAX_BODY)return J({ok:false,error:'حجم زیاد'},413);
      const txt=await request.text();if(txt.length>MAX_BODY)return J({ok:false,error:'حجم زیاد'},413);
      let body;try{body=JSON.parse(txt)}catch{throw bad('JSON نامعتبر')}
      const ip=request.headers.get('CF-Connecting-IP')||'?',rk='r:'+ip+':'+Math.floor(Date.now()/3600e3),n=+(await env.ORDERS.get(rk))||0;
      if(n>=RATE_MAX)return J({ok:false,error:'تعداد درخواست‌ها زیاد است؛ بعداً تلاش کنید'},429);
      const o=validate(body);await env.ORDERS.put('o:'+o.id,JSON.stringify(o));await env.ORDERS.put(rk,String(n+1),{expirationTtl:3700});
      return J({ok:true,id:o.id},201)}
    if(p==='/api/orders'&&request.method==='GET'){
      if(!env.ADMIN_KEY)return J({ok:false,error:'متغیر ADMIN_KEY در تنظیمات پروژه ساخته نشده است'},500);
      if(!await isAdmin(request,env))return J({ok:false,error:'unauthorized'},401);
      const after=u.searchParams.get('after')||'',keys=(await allKeys(env)).filter(k=>!after||k>'o:'+after),page=keys.slice(0,PAGE);
      const orders=(await Promise.all(page.map(k=>env.ORDERS.get(k)))).filter(Boolean).map(x=>JSON.parse(x));
      return J({orders,more:keys.length>PAGE})}
    const m=p.match(/^\/api\/orders\/([\w-]+)$/);
    if(m&&request.method==='DELETE'){
      if(!env.ADMIN_KEY)return J({ok:false,error:'ADMIN_KEY ساخته نشده'},500);
      if(!await isAdmin(request,env))return J({ok:false,error:'unauthorized'},401);
      await env.ORDERS.delete('o:'+m[1]);return J({ok:true})}
    return J({ok:false,error:'not found'},404)
  }catch(e){return J({ok:false,error:e.status?e.message:'خطای سرور'},e.status||500)}
}

export default{async fetch(request,env){const u=new URL(request.url);if(u.pathname==='/api'||u.pathname.startsWith('/api/'))return handle({request,env});return env.ASSETS.fetch(request)}};
