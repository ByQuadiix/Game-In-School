// Bundles the server (including @ki-firma/shared from TypeScript source) into
// dist/. npm packages stay external and are installed in the runtime image.
import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const here = import.meta.dirname;
rmSync(join(here, 'dist'), { recursive: true, force: true });

await build({
  entryPoints: ['src/main.ts', 'src/cli.ts', 'src/healthcheck.ts'].map((f) => join(here, f)),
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
