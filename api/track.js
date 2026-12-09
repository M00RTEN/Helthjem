const ENDPOINT = process.env.TRACKING_API;

const QUERY = `query GetTracking($parcelReference: String!) {
  getParcelTrackingDetails(parcelReference: $parcelReference) {
    events { createdAt location message { content description } }
    servicePoint { name }
    status
  }
}`;

const DELIVERED = /levert|delivered|hentet|utlevert|picked.?up/i;

function fmtTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleString('nb-NO', {
    timeZone: 'Europe/Oslo',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fail(res, code, error) {
  return res.status(code).json({ ok: false, error });
}

export default async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  // Bare svar til kall fra vår egen side
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') {
    return fail(res, 403, 'Ikke tillatt');
  }

  const nr = String(req.query.nummer || '').trim();
  if (!/^[A-Za-z0-9-]{6,40}$/.test(nr)) return fail(res, 400, 'Ugyldig sporingsnummer');
  if (!ENDPOINT) return fail(res, 200, 'Tjenesten er ikke satt opp');

  try {
    const r = await fetch(ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.helthjem.no',
        Referer: 'https://www.helthjem.no/',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
      body: JSON.stringify({
        operationName: 'GetTracking',
        query: QUERY,
        variables: { parcelReference: nr },
      }),
    });

    if (!r.ok) return fail(res, 200, 'Kunne ikke hente status');

    const json = await r.json();
    const d = json?.data?.getParcelTrackingDetails;
    if (!d) return fail(res, 200, 'Fant ikke pakken');

    const events = (d.events || [])
      .map(e => ({
        ts: Date.parse(e.createdAt) || 0,
        time: fmtTime(e.createdAt),
        description: e.message?.content || e.message?.description || '',
        city: e.location || '',
      }))
      .sort((a, b) => b.ts - a.ts);

    const latest = events[0] || {};

    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    return res.status(200).json({
      ok: true,
      status: latest.description || d.status || 'Ingen status ennå',
      city: latest.city || d.servicePoint?.name || '',
      time: latest.time || '',
      delivered: DELIVERED.test(`${d.status || ''} ${latest.description || ''}`),
      events: events.map(({ ts, ...rest }) => rest),
    });
  } catch {
    return fail(res, 200, 'Tjenesten svarer ikke akkurat nå');
  }
}
