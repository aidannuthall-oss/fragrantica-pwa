const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Serve static PWA files
app.use(express.static(path.join(__dirname, '../public')));

// Proxy endpoint
app.get('/proxy', async (req, res) => {
  const targetUrl = req.query.url;

  if (!targetUrl || !targetUrl.includes('fragrantica.com')) {
    return res.status(400).send('Invalid URL');
  }

  try {
    const response = await axios.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-AU,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Referer': 'https://www.fragrantica.com/',
        'Cache-Control': 'no-cache',
      },
      timeout: 15000,
      maxRedirects: 5,
    });

    let html = response.data;
    const $ = cheerio.load(html);

    // Rewrite all internal links to go through proxy
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      let absolute = href;
      if (href.startsWith('/')) {
        absolute = 'https://www.fragrantica.com' + href;
      } else if (!href.startsWith('http')) {
        return;
      }
      if (absolute.includes('fragrantica.com')) {
        $(el).attr('href', '/proxy?url=' + encodeURIComponent(absolute));
        // Tell parent about navigation
        $(el).attr('onclick', `window.parent.postMessage({type:'navigate',url:'${absolute}'},'*')`);
      }
    });

    // Rewrite image sources to go through proxy
    $('img[src]').each((_, el) => {
      const src = $(el).attr('src');
      if (!src) return;
      let absolute = src;
      if (src.startsWith('/')) absolute = 'https://www.fragrantica.com' + src;
      if (absolute.startsWith('http')) {
        $(el).attr('src', '/img-proxy?url=' + encodeURIComponent(absolute));
      }
    });

    // Fix form actions
    $('form[action]').each((_, el) => {
      const action = $(el).attr('action');
      if (action && action.includes('fragrantica.com')) {
        $(el).attr('action', '/proxy?url=' + encodeURIComponent(action));
      } else if (action && action.startsWith('/')) {
        $(el).attr('action', '/proxy?url=' + encodeURIComponent('https://www.fragrantica.com' + action));
      }
    });

    // Inject mobile-friendly overrides
    const mobileOverride = `
      <style>
        /* Mobile readability overrides */
        body { max-width: 100vw !important; overflow-x: hidden !important; }
        * { max-width: 100% !important; box-sizing: border-box; }
        img { height: auto !important; }
        /* Hide desktop nav/footer clutter */
        #header-top, .social-links-top, #cookie-bar { display: none !important; }
      </style>
    `;
    $('head').append(mobileOverride);

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('X-Frame-Options', 'ALLOWALL');
    res.send($.html());

  } catch (err) {
    console.error('Proxy error:', err.message);
    res.status(502).send(`
      <html><body style="font-family:sans-serif;padding:20px;background:#0f0e0d;color:#f0ede8;">
        <h2>Failed to load</h2>
        <p style="color:#9a9288">Fragrantica may be blocking this request.</p>
        <p style="color:#5c5650;font-size:12px">${err.message}</p>
        <script>window.parent.postMessage({type:'error',url:'${targetUrl}'},'*')</script>
      </body></html>
    `);
  }
});

// Image proxy (to avoid CORS/hotlink issues)
app.get('/img-proxy', async (req, res) => {
  const imgUrl = req.query.url;
  if (!imgUrl) return res.status(400).end();

  try {
    const response = await axios.get(imgUrl, {
      responseType: 'arraybuffer',
      headers: {
        'Referer': 'https://www.fragrantica.com/',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
      },
      timeout: 10000,
    });
    const contentType = response.headers['content-type'] || 'image/jpeg';
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(response.data);
  } catch {
    res.status(404).end();
  }
});

// Fallback: serve index.html for any other route
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.listen(PORT, () => {
  console.log(`Fragrantica PWA proxy running on port ${PORT}`);
});
