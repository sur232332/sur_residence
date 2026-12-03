import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';

function saveCustomGeoJsonPlugin(): Plugin {
  return {
    name: 'save-custom-geojson',
    configureServer(server) {
      server.middlewares.use('/__save_custom_geojson', (req, res, next) => {
        if (req.method !== 'POST') return next();
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          try {
            JSON.parse(body); // validate JSON
            const dest = path.resolve(__dirname, 'public/data/avan_custom.geojson');
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, body, 'utf8');
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), saveCustomGeoJsonPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
