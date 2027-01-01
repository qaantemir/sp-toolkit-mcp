import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

// Instrument the disposable bundle only. Fail if a measurement site moves.
const edits = {
  'src/checkpoint.ts': [
    ['const plain = serialize(value);', 'const plain = measure("serialize",()=>serialize(value));'],
    ['const bytes = read();', 'const bytes = measure("cacheRead",read);'],
    ['return deserialize(Buffer.concat([decipher.update(bytes.subarray(header.length, -16)), decipher.final()]));',
      'return measure("decode",()=>deserialize(Buffer.concat([decipher.update(bytes.subarray(header.length, -16)), decipher.final()])));'],
    ['const salt = randomBytes(16)', 'const sealStart=performance.now(); const salt = randomBytes(16)'],
    ['const temp = ', 'add("sealWithKdf",sealStart); const writeStart=performance.now(); const temp = '],
    ['return true;', 'add("cacheWrite",writeStart); return true;'],
  ],
  'src/client.ts': [
    ['const saved = cache.load(bypass);', 'const saved = measure("cacheLoad",()=>cache.load(bypass));'],
    ['const response = await fetch(`${url}?sinceSeq=', 'm.requests++; const requestStart=performance.now(); const response = await fetch(`${url}?sinceSeq='],
    ['if (response.status !== 200)\n      throw', 'add("headers",requestStart); if (response.status !== 200)\n      throw'],
    ['for await (const chunk of response.body)', 'const bodyStart=performance.now(); for await (const chunk of response.body)'],
    ['bytes += chunk.byteLength;', 'bytes += chunk.byteLength; m.bytes+=chunk.byteLength;'],
    ["chunks.push(Buffer.from(chunk));\n    }", 'chunks.push(Buffer.from(chunk));\n    } add("body",bodyStart);'],
    ['const parsed = page.safeParse(await readPage(response, undefined, budget));',
      `const raw=await readPage(response, undefined, budget);
       const parsed=measure("contract",()=>page.safeParse(raw));
       if(parsed.success){
         const p=parsed.data; m.pages++; m.rows+=p.ops.length;
         m.first??=p.ops[0]?.serverSeq; m.latest=p.latestSeq;
         m.snapshotClock ||= !!p.snapshotVectorClock; m.gap ||= !!p.gapDetected;
       }`],
    ['return parseJson(new TextDecoder(\'utf-8\', { fatal: true }).decode(Buffer.concat(chunks)));',
      `return measure("json",()=>parseJson(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));`],
    ['const next = { ...op.vectorClock };','let clockStart=performance.now(); const next = { ...op.vectorClock };'],
    ['let payload: unknown;\n        try {','add("clock",clockStart); let payload: unknown;\n        try {'],
    ['payload = parseJson(await decrypt(op.payload, SP_ENCRYPTION_PASSWORD));',
      `const text=await timed("decrypt",()=>decrypt(op.payload, SP_ENCRYPTION_PASSWORD));
       payload=measure("json",()=>parseJson(text));`],
    ['const observes = (v:', 'clockStart=performance.now(); const observes = (v:'],
    ['if (bootstrap) {\n          if (requiredRepair)', 'add("clock",clockStart); if (bootstrap) {\n          if (requiredRepair)'],
    ['const result = snapshot.safeParse(payload);','const result = measure("validation",()=>snapshot.safeParse(payload));'],
    ['snapshot.safeParse(state).success','measure("validation",()=>snapshot.safeParse(state)).success',2],
    ['validate(state);','measure("validation",()=>validate(state));',3],
    [': apply(state, op, payload);',': measure("apply",()=>apply(state, op, payload));'],
    ['clock = { ...clock };','clockStart=performance.now(); clock = { ...clock };'],
    ['seq = serverSeq;\n      }','add("clock",clockStart); m.applied++; seq = serverSeq;\n      }'],
    ["requireValid(performance.now() < budget.deadline, 'PAGE_LIMIT');",
      `const inTime=performance.now()<budget.deadline; if(!inTime)m.limit="deadline"; requireValid(inTime,'PAGE_LIMIT');`,2],
    ["throw new Error('PAGE_LIMIT');",`m.limit="pages"; throw new Error('PAGE_LIMIT');`],
    ['requireValid(bytes <= limit', 'if(bytes>limit)m.limit="pageBytes"; else if(budget?.remaining<0)m.limit="totalBytes"; requireValid(bytes <= limit'],
  ],
  'vendor/reducers.js': [
    ['\n  reduce,\n','\n  measuredReduce as reduce,\n'],
    ['var reduce = [','const measuredReduce=(...args)=>measure("reducer",()=>reduce(...args));\nvar reduce = ['],
  ],
  'vendor/encryption/legacy.ts': [
    ['return cached;', 'm.legacyHits++; return cached;'],
    ['const key = await subtle.deriveKey(', 'm.legacyMisses++; const key = await subtle.deriveKey('],
  ],
  'vendor/encryption/session-cache.ts': [
    ['const cached = sessionDecryptKeyCache.get(cacheKey);',
      'countSalt(encodeBase64(salt)); const cached = sessionDecryptKeyCache.get(cacheKey);'],
    ['return cached;', 'm.hits++; return cached;'],
    ['await deriveKeyFromPassword(password, salt.slice())',
      '(m.misses++, await timed("argon",()=>deriveKeyFromPassword(password,salt.slice())))'],
  ],
};
const pending = new Set(Object.keys(edits));
const target=process.argv[2]==='--test-account'?'replay-test-account':'replay-profile';
await build({
  entryPoints: [`scripts/${target}.mjs`], outfile: `dist/${target}.mjs`,
  platform:'node', format:'esm', bundle:true, packages:'external',
  plugins:[{name:'profile',setup(builder){
    builder.onLoad({filter:/(\.ts|reducers\.js)$/},({path})=>{
      const file=path.slice(process.cwd().length+1);
      if(!edits[file]) return;
      let contents=readFileSync(path,'utf8');
      for(const [from,to,count=1] of edits[file]){
        assert.equal(contents.split(from).length-1,count,`${file}: ${from}`);
        contents=contents.replaceAll(from,()=>to);
      }
      pending.delete(file);
      const metrics=JSON.stringify(`${process.cwd()}/scripts/replay-metrics.mjs`);
      return {loader:file.endsWith('.ts')?'ts':'js',contents:`import {m,measure,timed,add,countSalt} from ${metrics};\n${contents}`};
    });
  }}],
});
assert.equal(pending.size,0);
