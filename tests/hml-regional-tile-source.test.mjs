import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRegionalTileSource} from '../src/lib/hml-regional-tile-source.ts';
import {HML_ORIGIN} from '../src/lib/hml-mobile-transport.ts';
const a='"'+'a'.repeat(64)+'"',b='"'+'b'.repeat(64)+'"';
const result=etag=>({data:new ArrayBuffer(4),etag});
test('bounded concurrent archive reads, no bearer or alternate URL in key',async()=>{
 let running=0,peak=0,calls=0;
 const s=createRegionalTileSource({readRange:async(offset,length,signal,expected)=>{
   calls++; running++;peak=Math.max(peak,running);
   if(calls>2)assert.equal(expected,a);
   await new Promise(r=>setTimeout(r,5));running--;return result(a);
 }});
 assert.equal(s.getKey(),HML_ORIGIN+'/maps/v1/nordeste.pmtiles');
 await Promise.all(Array.from({length:12},(_,i)=>s.getBytes(i*4,4)));
 assert.equal(peak,2);assert.equal(calls,12);s.dispose();
});
test('a concurrent different ETag cannot silently change the archive',async()=>{
 const s=createRegionalTileSource({readRange:async(offset)=>result(offset===0?a:b)});
 const r=await Promise.allSettled([s.getBytes(0,4),s.getBytes(4,4)]);
 assert.equal(r.filter(v=>v.status==='fulfilled').length,1);
 assert.equal(r.filter(v=>v.status==='rejected').length,1);s.dispose();
});
test('cancel queued reads and abort in-flight on disposal',async()=>{
 let started=0;
 const s=createRegionalTileSource({readRange:async(_offset,_length,signal)=>{
   started++;
   return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));
 }});
 const ctrl=new AbortController();
 const reads=[s.getBytes(0,4),s.getBytes(4,4),s.getBytes(8,4,ctrl.signal),s.getBytes(12,4)];
 const done=Promise.allSettled(reads);
 ctrl.abort();s.dispose();
 assert.ok((await done).every(x=>x.status==='rejected'));assert.equal(started,2);
 await assert.rejects(s.getBytes(16,4));
});
test('does not send an already-aborted request or a conflicting expected ETag',async()=>{
 let n=0;const s=createRegionalTileSource({readRange:async()=>{n++;return result(a)}});
 await assert.rejects(s.getBytes(0,4,AbortSignal.abort()));
 await s.getBytes(0,4);await assert.rejects(s.getBytes(4,4,undefined,b),/version_changed/);
 assert.equal(n,1);s.dispose();
});
