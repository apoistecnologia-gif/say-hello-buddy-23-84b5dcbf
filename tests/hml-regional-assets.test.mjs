import { test } from "node:test";
import assert from "node:assert/strict";
import {createHmlRegionalAssets,MAX_REGIONAL_RANGE,REGIONAL_EXTRACT_SHA256} from "../src/lib/hml-regional-assets.ts";
import {HML_ORIGIN} from "../src/lib/hml-mobile-transport.ts";
const account="b216c838-d9bf-48ba-bf4b-9b8adc90dfda",token="synthetic.fixture.signature",etag='"'+"a".repeat(64)+'"';
const session=async()=>({access_token:token,user:{id:account}});
const make=(send,options={})=>createHmlRegionalAssets({origin:HML_ORIGIN,account,session,send,...options});
const range=(body=new Uint8Array([1,2,3]),headers={},status=206)=>new Response(body,{status,headers:{"Content-Type":"application/octet-stream","Content-Range":"bytes 4-6/100","Content-Length":"3",ETag:etag,...headers}});
test("only the pinned gateway gets the authenticated exact range and conditional ETag",async()=>{
 const client=make(async (url,init)=>{
  assert.equal(url,HML_ORIGIN+"/maps/v1/nordeste.pmtiles");
  assert.equal(init.method,"GET");assert.equal(init.headers.Authorization,"Bearer "+token);
  assert.equal(init.headers.Range,"bytes=4-6");assert.equal(init.headers["If-Match"],etag);
  assert.equal(init.redirect,"error");assert.equal(init.cache,"no-store");assert.equal(init.credentials,"omit");
  return range();
 });
 const r=await client.readRange(4,3,undefined,etag);assert.deepEqual([...new Uint8Array(r.data)],[1,2,3]);assert.equal(r.etag,etag);
});
test("rejects arbitrary origin and invalid or oversized ranges before network",async()=>{
 let calls=0;const send=async()=>{calls++;return range()};
 assert.throws(()=>make(send,{origin:"https://example.invalid"}));
 const c=make(send);for(const [offset,length] of [[-1,3],[1,0],[1,MAX_REGIONAL_RANGE+1],[1.5,3]])await assert.rejects(c.readRange(offset,length));
 assert.equal(calls,0);
});
test("fails closed on full download, inconsistent offsets, ETag, and truncated data",async()=>{
 for(const res of [()=>range(new Uint8Array([1,2,3]),{},200),()=>range(new Uint8Array([1,2,3]),{"Content-Range":"bytes 0-2/100"}),()=>range(new Uint8Array([1,2,3]),{ETag:'"'+"b".repeat(64)+'"'}),()=>range(new Uint8Array([1,2])),()=>range(new Uint8Array([1,2,3,4]))]){
  await assert.rejects(make(async()=>res()).readRange(4,3,undefined,etag));
 }
});
test("rejects missing or changed session and maps 412 to version changed",async()=>{
 let calls=0;await assert.rejects(make(async()=>{calls++;return range()},{session:async()=>null}).readRange(4,3),/hml_session_required/);assert.equal(calls,0);
 let n=0;const c=make(async()=>range(),{session:async()=>({access_token:++n===1?token:"new.fixture.signature",user:{id:account}})});
 await assert.rejects(c.readRange(4,3),/hml_session_changed/);
 await assert.rejects(make(async()=>new Response("",{status:412})).readRange(4,3),/hml_regional_version_changed/);
});
const row={osm_node_id:"1234",kind:"address",label:"Rua de teste",city:"Petrolina",neighborhood:null,lat:-9.4,lng:-40.5,eligible_for_ride:false};
const json=(rows,overrides={})=>new Response(JSON.stringify({source:"OSM_PBF",extract_sha256:REGIONAL_EXTRACT_SHA256,candidate:true,rows,...overrides}),{headers:{"Content-Type":"application/json"}});
test("search has fixed path and encoded query, no ride eligibility",async()=>{
 const c=make(async(url,init)=>{assert.equal(url,HML_ORIGIN+"/maps/v1/search?q=Rua+de+teste&limit=3");assert.equal(init.headers.Authorization,"Bearer "+token);return json([row]);});
 assert.deepEqual(await c.search("Rua de teste",3),[row]);
});
test("rejects oversized, malformed or eligible address results and wrong source",async()=>{
 for(const f of [()=>json([{...row,eligible_for_ride:true}]),()=>json([{...row,lat:100}]),()=>json([row,row,row,row]),()=>json([row],{extract_sha256:"wrong"}),()=>json([row],{candidate:false})])await assert.rejects(make(async()=>f()).search("Rua",3));
});
test("honors a pre-aborted request without sending a token",async()=>{
 const signal=AbortSignal.abort();let calls=0;await assert.rejects(make(async()=>{calls++;return range()}).readRange(4,3,signal));assert.equal(calls,0);
});
