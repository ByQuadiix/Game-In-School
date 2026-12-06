// Bundles the server (including @ki-firma/shared from TypeScript source) into
// dist/. npm packages stay external and are installed in the runtime image.
import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const here = import.meta.dirname;
rmSync(join(here, 'dist'), { recursive: true, force: true });

await build({
  // Flat output: dist/worker.js must sit next to dist/main.js (see worlds/host.ts).
  entryPoints: {
    main: join(here, 'src/main.ts'),
    cli: join(here, 'src/cli.ts'),
    healthcheck: join(here, 'src/healthcheck.ts'),
    worker: join(here, 'src/worlds/worker.ts'),
  },
  outdir: join(here, 'dist'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'externalize-npm-packages',
      setup(b) {
        // Bare imports (npm packages) stay external, except our own workspace package.
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          args.kind === 'entry-point' || isAbsolute(args.path) || args.path.startsWith('@ki-firma/')
            ? undefined
            : { path: args.path, external: true },
        );
      },
    },
  ],
});

cpSync(join(here, 'drizzle'), join(here, 'dist', 'drizzle'), { recursive: true });
