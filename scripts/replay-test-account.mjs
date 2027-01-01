import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openSync, fstatSync, readFileSync, constants, closeSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { connect } from '../src/client';
import { sample, m } from './replay-metrics.mjs';

// Separate opt-in build. Never fall back to the MCP process environment.
function config(dir){
  const git=(...args)=>spawnSync('git',args,{stdio:'ignore'}).status;
  if(process.argv[2]!=='--test-account' || process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='1' ||
    process.env.GIT_DIR || process.env.GIT_WORK_TREE || process.env.GIT_INDEX_FILE ||
    git('check-ignore','-q','.env.live')!==0 || git('ls-files','--error-unmatch','.env.live')!==1) throw Error();
  const fd=openSync('.env.live',constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=fstatSync(fd);
    if(!stat.isFile() || stat.nlink!==1 || stat.uid!==process.getuid() ||
      (stat.mode&0o7777)!==0o600 || stat.size>16384) throw Error();
    const env=parseEnv(readFileSync(fd,'utf8'));
    const {SP_TEST_SYNC_URL:url,SP_TEST_SYNC_TOKEN:token,SP_TEST_ENCRYPTION_PASSWORD:password,SP_TEST_MARKER:marker}=env;
    if(env.SP_LIVE_TESTS_ENABLED!=='true' || env.SP_LIVE_WRITE_TESTS_ENABLED!=='false' ||
      url!=='https://sync.super-productivity.com' || !password || !token || token.startsWith('sp_cap_') ||
      !/^SP-TEST-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(marker)) throw Error();
    return {marker,pull:connect({SP_SYNC_URL:url,SP_SYNC_TOKEN:token,SP_ENCRYPTION_PASSWORD:password,SP_MODE:'read-only',SP_CHECKPOINT_DIR:dir})};
  } finally { closeSync(fd); }
}

async function run(dir,phase){
  const {marker,pull}=config(dir);
  const base=await sample(phase,()=>pull());
  if(Object.values(base.state.task.entities).filter(t=>t.title===marker).length!==1) throw Error();
  if(phase==='restore' && (pull.checkpointStatus()!=='restored' || m.applied || m.misses)) throw Error();
  if(phase==='cold') await sample('warm',()=>pull(base));
  return createHash('sha256').update(JSON.stringify({...base,seen:[...base.seen]})).digest();
}

try {
  if(process.argv[3]==='--checkpoint'){
    config();
    const dir=mkdtempSync(join(tmpdir(),'sp-live-cache-'));
    try {
      const expected=await run(dir,'cold');
      const files=readdirSync(dir);
      if(files.length!==1 || !files[0].endsWith('.cache')) throw Error();
      console.log(JSON.stringify({checkpointBytes:statSync(join(dir,files[0])).size}));
      for(let i=0;i<3;i++){
        const start=performance.now();
        const child=spawnSync(process.execPath,[process.argv[1],'--test-account','--restore',dir],{
          stdio:['ignore','inherit','ignore','pipe'],timeout:190000,
        });
        if(child.status!==0 || !expected.equals(child.output[3])) throw Error();
        console.log(JSON.stringify({restoreProcessMs:Math.round(performance.now()-start),equal:true}));
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  } else if(process.argv[3]==='--restore'){
    const {writeSync}=await import('node:fs');
    writeSync(3,await run(process.argv[4],'restore'));
  } else await run(undefined,'cold');
} catch {
  console.error('TEST_ACCOUNT_STOPPED');
  process.exitCode=1;
}
