import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readSync, rmdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { deserialize, serialize } from 'node:v8';

const limit = 16 * 1024 * 1024;
// A 1.1 cursor lacks the preceding project edit needed across a concurrent pair.
const version = Buffer.from('SPCK:1:engine2:schema4:');
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

// Only a private local directory with trusted ancestors is supported.
export function checkpoint<T>(dir: string, endpoint: string, env: NodeJS.ProcessEnv) {
  const binding = hash(JSON.stringify([endpoint, env.SP_SYNC_TOKEN, env.SP_CLIENT_ID ?? '']));
  const path = join(dir, `${binding}.cache`);
  const lock = `${path}.lock`;
  let generation: string | null | undefined;
  const key = (salt: Buffer) => scryptSync(
    JSON.stringify([env.SP_ENCRYPTION_PASSWORD, env.SP_SYNC_TOKEN]),
    Buffer.concat([version, Buffer.from(binding), salt]), 32,
    { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
  );
  function read() {
    if (!isAbsolute(dir) || !process.getuid || !constants.O_NOFOLLOW) throw Error();
    readDirectory();
    let fd;
    try {
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > limit)
        throw Error();
      const bytes = Buffer.alloc(stat.size);
      if (readSync(fd, bytes) !== bytes.length) throw Error();
      return bytes;
    } finally { closeSync(fd); }
  }
  return {
    load(bypass = false): T | undefined {
      generation = undefined;
      try {
        const bytes = read();
        generation = bytes && hash(bytes);
        // A forced replay still needs the starting generation for compare-and-swap.
        if (bypass) return;
        const start = version.length;
        if (!bytes || bytes.length <= start + 44 || !bytes.subarray(0, start).equals(version)) return;
        const header = bytes.subarray(0, start + 28);
        const decipher = createDecipheriv('aes-256-gcm', key(header.subarray(start, start + 16)),
          header.subarray(start + 16), { authTagLength: 16 });
        decipher.setAAD(header);
        decipher.setAuthTag(bytes.subarray(-16));
        return deserialize(Buffer.concat([decipher.update(bytes.subarray(header.length, -16)), decipher.final()]));
      } catch { return; }
    },
    save(value: T) {
      if (generation === undefined) return false;
      try {
        const plain = serialize(value);
        if (plain.length + version.length + 44 > limit) return false;
        const salt = randomBytes(16), iv = randomBytes(12);
        const header = Buffer.concat([version, salt, iv]);
        const cipher = createCipheriv('aes-256-gcm', key(salt), iv);
        cipher.setAAD(header);
        const bytes = Buffer.concat([header, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
        const temp = `${path}.${randomBytes(16).toString('hex')}.tmp`;
        readDirectory();
        mkdirSync(lock, { mode: 0o700 });
        try {
          const current = read();
          if ((current && hash(current)) !== generation) return false;
          const fd = openSync(temp, 'wx', 0o600);
          try {
            try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
            renameSync(temp, path);
          } catch (error) {
            unlinkSync(temp);
            throw error;
          }
          generation = hash(bytes);
          const parent = openSync(dir, 'r');
          try { fsyncSync(parent); } finally { closeSync(parent); }
          return true;
        } finally { rmdirSync(lock); }
      } catch { return false; }
    },
  };

  function readDirectory() {
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.uid !== process.getuid!() || (stat.mode & 0o077)) throw Error();
  }
}
