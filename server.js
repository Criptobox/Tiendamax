import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

function rewritePreviewLinks(html) {
  return html
    .replaceAll('href="https://tiendamax.org"', 'href="/"')
    .replaceAll("href='https://tiendamax.org'", "href='/'")
    .replaceAll('https://tiendamax.org/', '/')
    .replaceAll('https://tiendamax.org', '/');
}

// Serve static category & product HTML pages with preview-safe relative links
app.get(['/p/:slug', '/c/:page', '/faq.html', '/formulario.html'], (req, res, next) => {
  const rel = req.path.replace(/^\/+/, '');
  const candidates = rel.endsWith('.html') ? [rel] : [`${rel}.html`, rel];
  for (const candidate of candidates) {
    const fullPath = path.resolve(__dirname, candidate);
    if (!fullPath.startsWith(__dirname) || !fs.existsSync(fullPath)) continue;
    if (fs.statSync(fullPath).isFile() && fullPath.endsWith('.html')) {
      try {
        const html = rewritePreviewLinks(fs.readFileSync(fullPath, 'utf8'));
        return res.type('html').send(html);
      } catch (err) {
        return next(err);
      }
    }
  }
  return next();
});

// Serve the complete cloned TiendaMax repository directly (supports extensionless .html URLs)
app.use(express.static(__dirname, { index: 'index.html', extensions: ['html'] }));

app.use((_req, res) => {
  const notFound = path.join(__dirname, '404.html');
  if (fs.existsSync(notFound)) {
    return res.status(404).type('html').send(rewritePreviewLinks(fs.readFileSync(notFound, 'utf8')));
  }
  return res.status(404).send('Not found');
});

app.listen(PORT, HOST, () => {
  console.log(`[TiendaMax] Serving full cloned repository at http://${HOST}:${PORT}`);
});
