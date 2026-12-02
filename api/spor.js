// Vercel serverless function: /api/track?nummer=XXXX
// Sett TRACKING_API i Vercel (Environment Variables), f.eks.
//   https://helthjem.no/api/v1/tracking/{nr}
// Finn riktig URL i nettleserens Nettverk-fane på helthjem.no/sporing.

const DEFAULT_API = 'https://helthjem.no/api/v1/tracking/{nr}';

const pick = (o, keys) => {
  for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k];
  return '';
};

function normalizeEvent(e) {
  return {
    time: pick(e, ['displayTime', 'time', 'timestamp', 'dateTime', 'date']),
    description: pick(e, ['description', 'status', 'text', 'eventDescription']),
    city: pick(e, ['city', 'location', 'place', 'postalPlace']),
  };
}

export default async function handler(req, res) {
  const nr = String(req.query.nummer || '').trim();
  if (!/^[A-Za-z0-9-]{6,40}$/.test(nr)) {
    return res.status(400).json({ ok: false, error: 'Ugyldig sporingsnummer' });
  }

  const url = (process.env.TRACKING_API || DEFAULT_API).replace('{nr}', encodeURIComponent(nr));

  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
    });

    if (!r.ok) {
      return res.status(200).json({ ok: false, error: `Fant ikke pakken (${r.status})` });
    }

    const data = await r.json();
    const events = (data.events || data.history || []).map(normalizeEvent);
    // Nyeste først
    const latest = data.latestEvent ? normalizeEvent(data.latestEvent) : events[0] || {};
    const status = latest.description || 'Ingen status ennå';

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json({
      ok: true,
      status,
      city: latest.city,
      time: latest.time,
      delivered: /levert|delivered|hentet/i.test(status),
      events,
    });
  } catch (err) {
    return res.status(200).json({
      ok: false,
      error: err.name === 'TimeoutError' ? 'Helthjem svarte ikke i tide' : 'Tjenesten er midlertidig utilgjengelig',
    });
  }
}
