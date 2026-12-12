import { defineConfig } from 'tsdown'

/** The relay ships the library (`index`) and the `dsh-aio-relay` CLI (`bin`). Declarations come from `tsc -b`. */
export default defineConfig({
  entry: ['lib/types/index.js', 'lib/types/bin.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
