const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.resolve(__dirname,"..",p),"utf8");
const {createHmac}=require("node:crypto");
const {COOKIE,TTL,createSession,validSession}=require("../lib/access-session");
test("New sessions are individually randomized; existing valid sessions remain usable",()=>{
 process.env.SITE_SESSION_SECRET="security-upgrade-test-secret-at-least-32-characters";
 const now=Date.now(),a=createSession(now),b=createSession(now);
 assert.notEqual(a,b);
 assert.ok(validSession(COOKIE+"="+a,now));
 assert.ok(validSession(COOKIE+"="+b,now));
 assert.ok(!validSession(COOKIE+"="+a.replace(/\.[a-f0-9]{32}\./,"."+"0".repeat(32)+"."),now));
 const expires=String(Math.floor(now/1000)+TTL);
 const legacy=expires+"."+createHmac("sha256",process.env.SITE_SESSION_SECRET).update(expires).digest("hex");
 assert.ok(validSession(COOKIE+"="+legacy,now));
});
test("Login rejects cross-origin and control-character redirect targets",async()=>{
 for(const [next,expected] of [["//evil.test","/"],["/\t/evil.test","/"],["/\\evil.test","/"],["/login","/"],["/archive?x=1#gallery","/archive?x=1#gallery"]]){
   let handler,redirect;
   const button={disabled:false},input={value:"test",focus(){},select(){}},error={textContent:""},form={querySelector:()=>button,addEventListener:(_,f)=>handler=f};
   const document={querySelector:s=>({"#login-form":form,"#site-pin":input,"#pin-error":error,"#leave-site":{addEventListener(){}}}[s])};
   const location={origin:"https://example.test",search:"?next="+encodeURIComponent(next),replace:x=>redirect=x};
   vm.runInNewContext(read("assets/login.js"),{document,location,URL,URLSearchParams,fetch:async()=>({ok:true})});
   await handler({preventDefault(){}});
   assert.equal(redirect,expected);
 }
});
function response(){return {headers:{},code:200,setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(c){this.code=c;return this;},json(v){this.payload=v;return this;},end(){this.ended=true;return this;}};}
test("Audio rejects malformed ranges, handles 416, and does not falsely promise seeking",async()=>{
 process.env.SITE_SESSION_SECRET="security-upgrade-test-secret-at-least-32-characters";
 const {default:handler}=await import("../api/audio.js");
 const id=read("api/audio.js").match(/"([A-Za-z0-9_-]{30,})"/)[1];
 const cookie=COOKIE+"="+createSession();
 const original=global.fetch;
 try{
  let calls=0,cancels=0;
  global.fetch=async()=>{calls++;return {ok:true,status:200,headers:new Headers({"content-type":"audio/mpeg"}),body:{cancel:async()=>cancels++}}};
  let r=response();await handler({method:"HEAD",headers:{cookie,range:"bytes=1-2,3-4"},query:{id}},r);assert.equal(r.code,400);assert.equal(calls,0);
  r=response();await handler({method:"HEAD",headers:{cookie},query:{id}},r);assert.equal(r.code,200);assert.equal(r.headers["accept-ranges"],undefined);assert.equal(cancels,1);
  global.fetch=async()=>({ok:false,status:416,headers:new Headers({"content-range":"bytes */100"}),body:{cancel:async()=>{}}});
  r=response();await handler({method:"GET",headers:{cookie,range:"bytes=999-"},query:{id}},r);assert.equal(r.code,416);assert.equal(r.headers["content-range"],"bytes */100");
 }finally{global.fetch=original;}
});
test("Private video is not publicly cached; song page defers media and uses responsive covers",()=>{
 const config=JSON.parse(read("vercel.json"));
 const cache=config.headers.find(x=>x.source==="/media/:path*").headers.find(x=>x.key==="Cache-Control");
 assert.equal(cache.value,"private, no-store");
 const js=read("assets/app.js");
 assert.match(js,/<audio preload="none"/);
 assert.match(js,/playsinline preload="none"/);
 assert.match(js,/responsiveCover/);
 assert.match(js,/saveData/);
});
