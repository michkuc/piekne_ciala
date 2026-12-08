/* Local browser smoke: the real HTML/CSS/JS, isolated from production PIN and Drive. */
const {chromium,webkit,devices}=require("playwright");
const assert=require("node:assert/strict");
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const types={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".webp":"image/webp",".svg":"image/svg+xml",".png":"image/png"};
const rate=8000, samples=rate*6, wav=Buffer.alloc(44+samples*2);
wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(samples*2,40);
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1");
 if(u.pathname==="/api/access"||u.pathname==="/api/visits"){res.setHeader("Content-Type","application/json");return res.end(JSON.stringify({authenticated:true,value:1}));}
 if(u.pathname==="/api/audio"){
   const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||"");
   let from=m?Number(m[1]):0,to=m&&m[2]?Math.min(Number(m[2]),wav.length-1):wav.length-1;
   if(from>=wav.length||to<from){res.writeHead(416,{"Content-Range":"bytes */"+wav.length});return res.end();}
   res.setHeader("Content-Type","audio/wav");res.setHeader("Accept-Ranges","bytes");res.setHeader("Content-Length",to-from+1);
   if(m){res.statusCode=206;res.setHeader("Content-Range","bytes "+from+"-"+to+"/"+wav.length);}
   return res.end(req.method==="HEAD"?undefined:wav.subarray(from,to+1));
 }
 let file=u.pathname==="/"?"/index.html":u.pathname.startsWith("/stories/")?"/song.html":u.pathname;
 if(!path.extname(file))file+=".html";
 file=path.resolve(root,"."+file);
 if(!file.startsWith(root+path.sep)){res.statusCode=403;return res.end();}
 try{const data=fs.readFileSync(file);res.setHeader("Content-Type",types[path.extname(file)]||"application/octet-stream");res.end(data);}
 catch{res.statusCode=404;res.end("Not found");}
});
(async()=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const origin="http://127.0.0.1:"+server.address().port;
 const profiles=[["desktop Chromium",chromium,{viewport:{width:1440,height:900}}],["Android Chromium",chromium,devices["Pixel 7"]],["iPhone WebKit",webkit,devices["iPhone 13"]]];
 for(const [name,engine,settings] of profiles){
   const browser=await engine.launch({headless:true});
   try{
    const context=await browser.newContext({...settings,reducedMotion:"reduce"});
    // Stub external images/fonts only: source media availability is a separate production check.
    await context.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.request().resourceType()==="image"?route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"><rect width="480" height="480" fill="#111"/></svg>'}):route.abort());
    const page=await context.newPage(),errors=[];
    page.on("pageerror",error=>errors.push(String(error)));
    const go=async url=>{
      const response=await page.goto(origin+url,{waitUntil:"load"});
      assert.equal(response.status(),200,url);
      await page.locator("main").waitFor();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const metrics=await page.evaluate(()=>({navigation:Math.round(performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd||0),overflow:document.documentElement.scrollWidth-innerWidth,paint:Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime||0)}));
      console.log(name,url,JSON.stringify(metrics));
      assert.ok(metrics.overflow<=2,name+" horizontal overflow "+url+" "+metrics.overflow);
    };
    await go("/");
    if(settings.isMobile){await page.locator(".nav-toggle").click();assert.equal(await page.locator(".nav-toggle").getAttribute("aria-expanded"),"true");await page.keyboard.press("Escape");assert.equal(await page.locator(".nav-toggle").getAttribute("aria-expanded"),"false");}
    await go("/music");
    assert.equal(await page.locator("[data-series-grid] .song-card").count(),23);
    await go("/archive");
    assert.equal(await page.locator("[data-archive-grid] [data-archive-category]:not([hidden])").count(),15);
    await page.locator('[data-archive-filter="all"]').click();
    assert.equal(await page.locator("[data-archive-grid] [data-archive-category]:not([hidden])").count(),70);
    await page.locator("[data-archive-grid] [data-lightbox-src]").first().click();
    assert.equal(await page.locator(".lightbox.show").count(),1);
    await page.locator(".lightbox-close").click();
    assert.equal(await page.locator(".lightbox.show").count(),0);
    await go("/playlist");
    assert.equal(await page.locator("[data-add-track]").count(),23);
    await page.locator("[data-add-all]").click();
    assert.equal(await page.locator("[data-play-index]").count(),23);
    if(engine===chromium){await page.locator("[data-playlist-toggle]").click();await page.waitForFunction(()=>{const a=document.querySelector("[data-playlist-audio]");return a&&!a.paused&&a.currentTime>0;},{},{timeout:15000});await page.locator("[data-playlist-toggle]").click();}
    await go("/stories/cieply-grzech");
    assert.equal(await page.locator("[data-audio]").count(),1);
    await go("/brutal-true");
    assert.equal(await page.locator("[data-bt-card]").count(),160);
    await page.locator('[data-bt-series-link="06"]').click();
    assert.equal(await page.locator('[data-bt-series="06"]:not([hidden]) [data-bt-card]').count(),30);
    assert.deepEqual(errors,[],name+" uncaught errors");
    await context.close();
   }finally{await browser.close();}
 }
 console.log("Browser UX smoke passed: 3 profiles; local fixture audio and external image placeholders.");
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
