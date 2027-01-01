export let m;
const salts=new Set();
export function countSalt(salt) {
  salts.add(salt);
}
export function add(key,start) {
  m[key]=(m[key]??0)+performance.now()-start;
}
export function measure(key,fn) {
  const start=performance.now();
  try { return fn(); } finally { add(key,start); }
}
export async function timed(key,fn) {
  const start=performance.now();
  try { return await fn(); } finally { add(key,start); }
}
export async function sample(phase,fn) {
  m={phase,requests:0,pages:0,bytes:0,rows:0,applied:0,hits:0,misses:0,legacyHits:0,legacyMisses:0};
  const clone=globalThis.structuredClone;
  globalThis.structuredClone=(...args)=>measure('clone',()=>clone(...args));
  const cpu=process.cpuUsage();
  try {
    const cursor=await timed('wall',fn);
    m.accepted=cursor.seq;
    return cursor;
  } catch(e) {
    m.error=['PAGE_LIMIT','RESPONSE_LIMIT','GAP','NETWORK','AUTH','HTTP','DELTA','CLOCK','DECRYPT','ORDER','CONTRACT','UNSUPPORTED','SNAPSHOT'].includes(e.message)?e.message:'OTHER';
    throw Error('PROFILE_FAILED');
  } finally {
    globalThis.structuredClone=clone;
    m.distinctSalts=salts.size;
    salts.clear();
    const {user,system}=process.cpuUsage(cpu);
    Object.assign(m,{user:user/1000,system:system/1000,peakMiB:process.resourceUsage().maxRSS/1024});
    console.log(JSON.stringify(m,(_,v)=>typeof v==='number'?Math.round(v*100)/100:v));
  }
}
