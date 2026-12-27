import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['login.jsx'],
  outfile: '../public/privy.js',
  bundle: true,
  minify: true,
  platform: 'browser',
  // Reown uses Zod 3's API, shipped through Zod 4's compatibility export.
  plugins: [{
    name: 'reown-zod-compat',
    setup(build) {
      build.onResolve({filter:/^zod$/}, args => {
        if (args.importer.replaceAll('\\','/').includes('/@reown/appkit-wallet/')) {
          return build.resolve('zod/v3', {resolveDir:args.resolveDir,kind:args.kind});
        }
      });
    }
  }],
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  legalComments: 'inline',
  define: {'process.env.NODE_ENV': '"production"', global: 'globalThis'},
  logLevel: 'info'
});
