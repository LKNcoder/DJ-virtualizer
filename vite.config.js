import fs from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'dev-repo-zip-download',
      configureServer(server) {
        server.middlewares.use('/__download_repo.zip', (_req, res) => {
          const zipPath = '/home/antigravity/dj-virtualizer.zip';
          if (!fs.existsSync(zipPath)) {
            res.statusCode = 404;
            res.end('Archive not found');
            return;
          }
          const stat = fs.statSync(zipPath);
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', 'attachment; filename="DJ-virtualizer.zip"');
          res.setHeader('Content-Length', stat.size);
          fs.createReadStream(zipPath).pipe(res);
        });
      }
    }
  ],
  optimizeDeps: {
    include: [
      'three',
      '@tensorflow/tfjs-core',
      '@tensorflow/tfjs-backend-webgl',
      '@tensorflow/tfjs-backend-cpu',
      '@tensorflow-models/pose-detection',
      '@tensorflow-models/hand-pose-detection',
      'peerjs',
      'qrcode'
    ]
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    cors: true
  },
  build: {
    target: 'esnext'
  }
});
