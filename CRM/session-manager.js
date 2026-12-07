/* Provider-issued sessions only; token lifetimes and server permission checks are unchanged. */
(()=>{'use strict';const nativeFetch=window.fetch.bind(window);
window.GoatSessionManager={create(config){
 const key=config.key;
 const retryKey=key+':refresh-after';
 let current=null,flight=null;
 function expiryInMilliseconds(value){
  const timestamp=Number(value);
  if(!Number.isFinite(timestamp)||timestamp<=0)return 0;
  return timestamp<1e12?timestamp*1000:timestamp;
 }
 function read(){
  try{
   const raw=localStorage.getItem(key);
   current=raw?JSON.parse(raw):null;
   if(current)current.expires_at=expiryInMilliseconds(current.expires_at);
  }catch{}
  return current;
 }
 function save(data){
  current={
   access_token:data.access_token,
   refresh_token:data.refresh_token||null,
   expires_at:expiryInMilliseconds(data.expires_at)||Date.now()+Number(data.expires_in||3600)*1000
  };
  localStorage.setItem(key,JSON.stringify(current));
  localStorage.removeItem(retryKey);
  config.onSession?.(current);
  return current;
 }
 function clear(){current=null;localStorage.removeItem(key);localStorage.removeItem(retryKey);config.onSession?.(null);}
 function peek(){const s=read();return s?.access_token&&s.expires_at>Date.now()?s.access_token:null;}
 function needsRenewal(session){
  return session.expires_at<=Date.now()+30000;
 }
 async function ensure(){
  const state=read();
  if(!state?.access_token)return null;
  if(!needsRenewal(state))return state.access_token;
  if(!state.refresh_token){if(state.expires_at>Date.now())return state.access_token;config.onMissingRefresh?.();return null;}
  if(flight)return flight;
  const renew=async()=>{
   const s=read();
   if(!s?.access_token)return null;
   if(!needsRenewal(s))return s.access_token;
   if(Number(localStorage.getItem(retryKey))>Date.now()){
    const valid=peek();
    if(valid)return valid;
    throw Error('Sign-in renewal is temporarily unavailable. Try again in a minute.');
   }
   try{
    const fresh=await config.renew(s,nativeFetch);
    if(read()?.refresh_token!==s.refresh_token)return peek();
    if(!fresh?.access_token)throw Error('Session renewal returned no access token');
    return save({...fresh,refresh_token:fresh.refresh_token||s.refresh_token}).access_token;
   }catch(e){
    if(read()?.refresh_token!==s.refresh_token)return peek();
    if(e.terminal){clear();config.onInvalid?.(e);throw e;}
    localStorage.setItem(retryKey,String(Date.now()+Math.max(e.retryAfterMs||0,e.status===429?60000:10000)));
    const valid=peek();
    if(valid)return valid;
    throw e;
   }
  };
  flight=(navigator.locks?.request?navigator.locks.request('goat-session:'+key,renew):renew()).finally(()=>{flight=null});
  return flight;
 }
 function installFetch(hosts){const previous=window.fetch.bind(window);window.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href),headers=new Headers(init.headers||(typeof input==='object'?input.headers:undefined));
  const auth=headers.get('authorization')||'',s=read();
  if(!url.pathname.startsWith('/auth/v1/token')&&hosts.includes(url.hostname)&&s?.access_token&&(auth==='Bearer '+s.access_token||auth===s.access_token)){
   const next=await ensure();if(!next)throw Error('Sign in is required to continue.');headers.set('authorization',auth.startsWith('Bearer ')?'Bearer '+next:next);
   return previous(input,{...init,headers});
  }
  return previous(input,init);
 };}
 read();if(current)config.onSession?.(current);
 const wake=()=>{if(!document.hidden)ensure().catch(()=>{});};
 const timer=setInterval(wake,30000);window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
 window.addEventListener('storage',e=>{if(e.key===key){const s=read();config.onSession?.(s);if(!s)config.onSignedOut?.();}});
 return {set:save,clear,peek,ensure,read,installFetch,stop:()=>clearInterval(timer)};
}};
})();
