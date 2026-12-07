import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {validSession} from "../lib/access-session.js";

const AUDIO_IDS = new Set([
  "1SuXyUfOStEH5deRssh6F-WoHRTZCEHHo",
  "1OSiIajlPBnxQR06KHVsGcuKIrtHCwlX7",
  "1mRQOUDVFKZodTqoOk7OFyXa3Ahvj3na2",
  "1iMMWrQ2OD6kU4OWbgR7QxZRD6UIS2oJ3",
  "1VhCTqQfBfLRTIC9wFZrWCuIJtsNNnmY1",
  "1cWKxtd6zsibxbaTcVXFJMdiG9JSRPvZB",
  "1DEIHAVo476Pc5PRHHuckuhGC-nfz4ASD",
  "1g9mjeQicgNYrbpOt3C8crwxGfO567LsI",
  "19Xybz1qBIFBax8twfBfe2YtwXge7144I",
  "1MI6Ka3gBar0_8s8GcFO3jFxzmHKRPvWv",
  "1QpwpmUvRzYuLRrU2lSDmlQCu4E-G8MaU",
  "1Rr9mg9agoVqBSeHnV0ZKMYtNXG1CYAmh",
  "1YXbdD9AWnoMwkYmtBhpiJJWrqTs5SbNm",
  "1Xa-pik2YvJt4mrsxgdl-51ke1VbOmY1E",
  "15v54RIofNtSrW26PIfQ7IplIjvDuE3jU",
  "13gqI1nOaNHv2GJTzCq9LG4Po-uGfK2_o",
  "1dqo862rBr9JK6ELZSuj-nb7FPd2R1vjh",
  "1bqXNrUNjBtAQ0pEgF_sS1aQRBs1Y88AJ",
  "19dNX7S6TNQkJSitblaWRS-Ul5Wj1P3tj",
  "16VlS3B2Sdb953qlH8D7YcsH3etnlnPpw",
  "11GLdHOWS0qVf3_TaIDCBwzTo4DitVsBr",
  "1mA-p3nbOAx1rx7HVv8BNOzgIpBCXPtgT",
  "1WDM5vw1I_VMWQ0PJZb5OLXdZcDUidT-u"
]);

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Vary", "Cookie");
  if (!validSession(request.headers.cookie)) {
    response.status(401).json({error:"Unauthorized"});
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    response.status(405).end();
    return;
  }
  const id = typeof request.query.id === "string" ? request.query.id : "";
  if (!AUDIO_IDS.has(id)) {
    response.status(404).json({ error: "Audio not found" });
    return;
  }

  const headers = {"Accept-Encoding":"identity"};
  const range = request.headers.range;
  if (range !== undefined) {
    if (typeof range !== "string" || !/^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/.test(range)) {
      response.status(400).json({error:"Invalid audio range"});
      return;
    }
    const [start,end]=range.slice(6).split("-");
    if(start && end && Number(start)>Number(end) || !start && Number(end)===0) {
      response.status(400).json({error:"Invalid audio range"});
      return;
    }
    headers.Range=range;
  }
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(), 15000);
  let upstream;
  try {
    upstream = await fetch("https://drive.google.com/uc?export=download&id="+id, {headers,signal:controller.signal});
    clearTimeout(timeout);
    if (upstream.status===416) {
      const contentRange=upstream.headers.get("content-range");
      if(contentRange && /^bytes \*\/\d+$/.test(contentRange)) response.setHeader("Content-Range",contentRange);
      await upstream.body?.cancel();
      response.status(416).end();
      return;
    }
    if (!upstream.ok) {
      await upstream.body?.cancel();
      response.status(502).json({error:"Audio source unavailable"});
      return;
    }
    const contentType = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("audio/") && !["application/octet-stream", "binary/octet-stream"].includes(contentType)) {
      await upstream.body?.cancel();
      response.status(502).json({error:"Audio source did not return audio data"});
      return;
    }
    const contentRange=upstream.headers.get("content-range");
    if (upstream.status===206 && !/^bytes \d+-\d+\/(?:\d+|\*)$/.test(contentRange||"")) {
      await upstream.body?.cancel();
      response.status(502).json({error:"Invalid audio source range"});
      return;
    }
    if(request.method!=="HEAD" && !upstream.body) {
      response.status(502).end();
      return;
    }
    response.status(upstream.status);
    response.setHeader("Content-Type", contentType);
    if (upstream.status===206 || upstream.headers.get("accept-ranges")==="bytes") response.setHeader("Accept-Ranges", "bytes");
    const encoding=upstream.headers.get("content-encoding");
    for (const header of ["content-length","content-range","etag","last-modified"]) {
      if(encoding && encoding!=="identity" && (header==="content-length" || header==="content-range")) continue;
      const value=upstream.headers.get(header);
      if(value) response.setHeader(header,value);
    }
    if (request.method==="HEAD") {
      await upstream.body?.cancel();
      response.end();
      return;
    }
    await pipeline(Readable.fromWeb(upstream.body), response);
  } catch {
    if (!response.headersSent && !response.destroyed) response.status(502).json({error:"Audio stream failed"});
    else if (!response.destroyed) response.destroy?.();
  } finally {clearTimeout(timeout);}
}
