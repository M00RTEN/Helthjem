// Vercel serverless function: /api/track?nummer=XXXX
// Henter sporing fra Helthjems GraphQL-endepunkt (uoffisielt, kan endre seg).

const GRAPHQL_URL = process.env.TRACKING_API || 'https://services.helthjem.no/graphql';

const QUERY = `query GetTracking($parcelReference: String!) {
  getParcelTrackingDetails(parcelReference: $parcelReference) {
    parcelReference
    estimatedDelivery { message { content description } reason }
    events { createdAt location message { content description } }
    noticeData { message title }
    servicePoint { name postalArea }
    shop { name }
    status
    statusProgressStep
  }
}`;

function fmtTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return iso || '';
  return d.toLocaleString('nb-NO', {
    timeZone: 'Europe/Oslo',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function normalizeEvent(e) {
  return {
    time: fmtTime(e.createdAt),
    ts: e.createdAt ? Date.parse(e.createdAt) || 0 : 0,
    description: e.message?.content || e.message?.description || '',
    city: e.location || '',
  };
}

export default async function handler(req, res) {
  const nr = String(req.query.nummer || '').trim();
  if (!/^[A-Za-z0-9-]{6,40}$/.test(nr)) {
    return res.status(400).json({ ok: false, error: 'Ugyldig sporingsnummer' });
  }

  try {
    const r = await fetch(GRAPHQL_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.helthjem.no',
        Referer: `https://www.helthjem.no/sporing/${encodeURIComponent(nr)}`,
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
      body: JSON.stringify({
        operationName: 'GetTracking',
        query: QUERY,
        variables: { parcelReference: nr },
      }),
    });

    if (!r.ok) {
      return res.status(200).json({ ok: false, error: `Helthjem svarte med feil (HTTP ${r.status})` });
    }

    const json = await r.json();
    const d = json?.data?.getParcelTrackingDetails;

    if (!d) {
      const msg = json?.errors?.[0]?.message;
      return res.status(200).json({
        ok: false,
        error: msg ? `Helthjem: ${msg}` : 'Fant ikke pakken hos Helthjem',
      });
    }

    // Nyeste først
    const events = (d.events || []).map(normalizeEvent).sort((a, b) => b.ts - a.ts);
    const latest = events[0] || {};
    const eta = d.estimatedDelivery?.message?.content;
    const status = latest.description || d.status || 'Ingen status ennå';

    const delivered = /levert|delivered|hentet|utlevert|picked.?up/i.test(`${d.status || ''} ${latest.description || ''}`);

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json({
      ok: true,
      status,
      city: latest.city || d.servicePoint?.name || '',
      time: latest.time || '',
      delivered,
      shop: d.shop?.name || '',
      eta: eta || '',
      events: events.map(({ ts, ...e }) => e),
    });
  } catch (err) {
    return res.status(200).json({
      ok: false,
      error: err.name === 'TimeoutError' ? 'Helthjem svarte ikke i tide' : 'Tjenesten er midlertidig utilgjengelig',
    });
  }
}
