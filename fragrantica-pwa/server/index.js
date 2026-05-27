const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const USER_AGENTS = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
];

function randomUA() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

function buildHeaders(referer) {
  const ua = randomUA();
  const isChrome = ua.includes('Chrome');
  return {
    'User-Agent': ua,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Referer': referer || 'https://www.google.com/',
    'Cache-Control': 'max-age=0',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': referer ? 'same-origin' : 'cross-site',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    ...(isChrome ? {
      'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"macOS"',
    } : {}),
  };
}

app.use(express.static(path.join(__dirname, '../public')));

app.get('/proxy', async (req, res) => {
  const targetUrl = req.query.url;
  const referer = req.query.ref || null;

  if (!targetUrl || !targetUrl.includes('fragrantica.com')) {
    return res.status(400).send('Invalid URL');
  }

  try {
    // Small random delay to look more human
    await new Promise(r => setTimeout(r, 200 + Math.random() * 400));

    const response = await axios.get(targetUrl, {
      headers: buildHeaders(referer),
      timeout: 20000,
      maxRedirects: 5,
      validateStatus: s => s < 500,
    });

    if (response.status === 403 || response.status === 429) {
      return res.status(response.status).send(`
        <html><body style="font-family:sans-serif;padding:20px;background:#0f0e0d;color:#f0ede8;">
          <h2>Blocked (${response.status})</h2>
          <p style="color:#9a9288">Fragrantica blocked this request. Try again in a moment.</p>
          <script>window.parent.postMessage({type:'error',code:${response.status}},'*')</script>
        </body></html>
      `);
    }

    const $ = cheerio.load(response.data);

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      let absolute = href;
      if (href.startsWith('/')) absolute = 'https://www.fragrantica.com' + href;
      else if (!href.startsWith('http')) return;
      if (absolute.includes('fragrantica.com')) {
        $(el).attr('href', `/proxy?url=${encodeURIComponent(absolute)}&ref=${encodeURIComponent(targetUrl)}`);
        $(el).attr('onclick', `window.parent.postMessage({type:'navigate',url:'${absolute}'},'*')`);
      }
    });

    $('img[src]').each((_, el) => {
      const src = $(el).attr('src');
      if (!src) return;
      let absolute = src.startsWith('/') ? 'https://www.fragrantica.com' + src : src;
      if (absolute.startsWith('http')) $(el).attr('src', '/img-proxy?url=' + encodeURIComponent(absolute));
    });

    $('img[data-src]').each((_, el) => {
      const src = $(el).attr('data-src');
      if (!src) return;
      let absolute = src.startsWith('/') ? 'https://www.fragrantica.com' + src : src;
      if (absolute.startsWith('http')) {
        $(el).attr('src', '/img-proxy?url=' + encodeURIComponent(absolute));
        $(el).removeAttr('data-src');
      }
    });

    $('form[action]').each((_, el) => {
      const action = $(el).attr('action');
      if (!action) return;
      const absolute = action.startsWith('/') ? 'https://www.fragrantica.com' + action : action;
      if (absolute.includes('fragrantica.com')) {
        $(el).attr('action', '/proxy?url=' + encodeURIComponent(absolute));
      }
    });

    $('head').append(`
      <style>
        body { max-width: 100vw !important; overflow-x: hidden !important; }
        * { max-width: 100% !important; box-sizing: border-box; }
        img { height: auto !important; }
        #header-top, .social-links-top, #cookie-bar, .gdpr-bar { display: none !important; }
      </style>
    `);

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('X-Frame-Options', 'ALLOWALL');
    res.set('Cache-Control', 'public, max-age=300');
    res.send($.html());

  } catch (err) {
    console.error('Proxy error:', err.message);
    res.status(502).send(`
      <html><body style="font-family:sans-serif;padding:20px;background:#0f0e0d;color:#f0ede8;">
        <h2>Failed to load</h2>
        <p style="color:#9a9288">Fragrantica may be blocking this request.</p>
        <p style="color:#5c5650;font-size:12px">${err.message}</p>
        <script>window.parent.postMessage({type:'error'},'*')</script>
      </body></html>
    `);
  }
});

app.get('/img-proxy', async (req, res) => {
  const imgUrl = req.query.url;
  if (!imgUrl) return res.status(400).end();
  try {
    const response = await axios.get(imgUrl, {
      responseType: 'arraybuffer',
      headers: {
        'Referer': 'https://www.fragrantica.com/',
        'User-Agent': randomUA(),
      },
      timeout: 10000,
    });
    res.set('Content-Type', response.headers['content-type'] || 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(response.data);
  } catch {
    res.status(404).end();
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.listen(PORT, () => {
  console.log(`Fragrantica PWA proxy running on port ${PORT}`);
});
