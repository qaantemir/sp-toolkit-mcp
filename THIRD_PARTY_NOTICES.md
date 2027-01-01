# Third-party notices

[Русский](THIRD_PARTY_NOTICES.ru.md) · [Documentation](docs/en/README.md)

The project [MIT license](LICENSE) covers original source, documentation and
synthetic fixtures. Retain the following notices when redistributing the code
or the compiled package.

## Super Productivity 20.4.0

[Source at 6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8)
— Copyright (c) 2018 Johannes Millan. MIT; the complete notice is in
[vendor/LICENSE](vendor/LICENSE), included in the tarball.

- `vendor/supersync-http-*.ts` comes from `packages/shared-schema/src`;
  the other TypeScript files in `vendor/` come from `packages/sync-core/src`.
  Under the upstream repository license. Local changes: Node Argon2id fast path
  (`encryption/argon2.ts`) and bounded cache size (`encryption/session-cache.ts`).
- `scripts/reducers.mjs` builds `vendor/reducers.js` from the application,
  shared schema and dependencies, with headless platform and logging adapters.
  `dist/core.js` contains compiled upstream code. Upstream package metadata
  inside the bundle includes the upstream author's public attribution.
- `scripts/oracle.mjs` derives `test/oracle.js` from the task adapter,
  cleared-field helper and update handler. The action catalog includes
  extracted TypeScript declarations. Adaptations of sync-provider logic,
  test examples based on upstream contracts and excerpts use the same license.
  The lab server and browser application are separate test installations.

## Nano ID 5.1.16

[Nano ID](https://github.com/ai/nanoid/tree/5.1.16) and its URL alphabet are
embedded in the generated reducers and compiled core via the **upstream**
lockfile. This is separate from build tools' own versions of Nano ID.

```text
The MIT License (MIT)

Copyright 2017 Andrey Sitnik <andrey@sitnik.es>

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Separately installed software

The release does not redistribute `node_modules`. npm fetches dependencies
under their own terms (see each package's license and the release CycloneDX
inventory). The production lock includes MIT, ISC, BSD-2-Clause, BSD-3-Clause,
0BSD and Apache-2.0 packages. Development-only tools also include MPL-2.0.
Names of projects and clients identify interoperability; no endorsement is implied.
