const UPSTREAM = "https://opensubtitles-v3.strem.io";

const MANIFEST = {
  id: "org.nuvio.ciftaltyazi",
  version: "1.0.0",
  name: "Çift Altyazı (TR + EN)",
  description: "Nuvio için Türkçe ve İngilizce çift altyazı eklentisi",
  resources: ["subtitles"],
  types: ["movie", "series"],
  idPrefixes: ["tt"],
  catalogs: []
};

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; NuvioDualSub/1.0)",
  Accept: "*/*"
};

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
}

function sendJson(res, status, data, cacheSeconds) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (cacheSeconds) {
    res.setHeader("Cache-Control", `public, max-age=${cacheSeconds}`);
  }
  res.end(JSON.stringify(data));
}

function sendText(res, status, text, cacheSeconds) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  if (cacheSeconds) {
    res.setHeader("Cache-Control", `public, max-age=${cacheSeconds}`);
  }
  res.end(text);
}

function isAllowedSubtitleUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "strem.io" ||
      h.endsWith(".strem.io") ||
      h === "opensubtitles.org" ||
      h.endsWith(".opensubtitles.org") ||
      h === "opensubtitles.com" ||
      h.endsWith(".opensubtitles.com")
    );
  } catch {
    return false;
  }
}

function parseTime(str) {
  const s = str.trim();
  let m = s.match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (m) {
    return (
      (parseInt(m[1], 10) * 3600 +
        parseInt(m[2], 10) * 60 +
        parseInt(m[3], 10)) *
        1000 +
      parseInt(m[4].padEnd(3, "0"), 10)
    );
  }
  m = s.match(/^(\d{1,2}):(\d{2})[,.](\d{1,3})$/);
  if (m) {
    return (
      (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000 +
      parseInt(m[3].padEnd(3, "0"), 10)
    );
  }
  return null;
}

function formatTime(ms) {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rem = total % 1000;
  return (
    String(h).padStart(2, "0") +
    ":" +
    String(m).padStart(2, "0") +
    ":" +
    String(s).padStart(2, "0") +
    "," +
    String(rem).padStart(3, "0")
  );
}

function cleanText(text) {
  return text
    .replace(/\{[^}]*\}/g, "")
    .replace(/<[^>]*>/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

function parseSrt(raw) {
  const normalized = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const blocks = normalized.trim().split(/\n\s*\n/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;

    const parts = lines[timeIdx].split("-->");
    if (parts.length < 2) continue;

    const start = parseTime(parts[0]);
    const endToken = parts[1].trim().split(/\s+/)[0];
    const end = parseTime(endToken);
    if (start === null || end === null || end <= start) continue;

    const text = cleanText(lines.slice(timeIdx + 1).join("\n"));
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

function mergeSrt(raw1, raw2) {
  const cues1 = parseSrt(raw1);
  const cues2 = parseSrt(raw2);
  const events = [];

  for (let i = 0; i < cues1.length; i++) {
    events.push({ time: cues1[i].start, type: 1, track: 0, idx: i });
    events.push({ time: cues1[i].end, type: 0, track: 0, idx: i });
  }
  for (let i = 0; i < cues2.length; i++) {
    events.push({ time: cues2[i].start, type: 1, track: 1, idx: i });
    events.push({ time: cues2[i].end, type: 0, track: 1, idx: i });
  }

  events.sort((a, b) => a.time - b.time || a.type - b.type);

  const active = [new Set(), new Set()];
  const merged = [];
  let i = 0;
  let prevTime = null;

  while (i < events.length) {
    const curTime = events[i].time;

    if (prevTime !== null && curTime - prevTime >= 30) {
      const t1 = [
        ...new Set(
          [...active[0]].sort((a, b) => a - b).map((idx) => cues1[idx].text)
        )
      ].join(" ");
      const t2 = [
        ...new Set(
          [...active[1]].sort((a, b) => a - b).map((idx) => cues2[idx].text)
        )
      ].join(" ");

      const combined = t1 && t2 ? `${t1}\n${t2}` : t1 || t2;
      if (combined) {
        const last = merged[merged.length - 1];
        if (last && last.text === combined && last.end === prevTime) {
          last.end = curTime;
        } else {
          merged.push({ start: prevTime, end: curTime, text: combined });
        }
      }
    }

    while (i < events.length && events[i].time === curTime) {
      const ev = events[i];
      if (ev.type === 1) active[ev.track].add(ev.idx);
      else active[ev.track].delete(ev.idx);
      i++;
    }
    prevTime = curTime;
  }

  return (
    merged
      .map(
        (c, idx) =>
          `${idx + 1}\n${formatTime(c.start)} --> ${formatTime(c.end)}\n${c.text}`
      )
      .join("\n\n") + "\n"
  );
}

async function fetchOpenSubtitles(type, rawId, extra) {
  const urls = [];
  if (extra) {
    urls.push(`${UPSTREAM}/subtitles/${type}/${rawId}/${extra}.json`);
  }
  urls.push(`${UPSTREAM}/subtitles/${type}/${rawId}.json`);

  for (const u of urls) {
    try {
      const r = await fetch(u, {
        headers: FETCH_HEADERS,
        signal: AbortSignal.timeout(8000)
      });
      if (!r.ok) continue;
      const data = await r.json();
      if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
        return data.subtitles;
      }
    } catch {
      // Yedek adresi dene
    }
  }
  return [];
}

module.exports = async (req, res) => {
  setCors(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 200;
    res.end();
    return;
  }

  try {
    const proto = req.headers["x-forwarded-proto"] || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
    const baseUrl = `${proto}://${host}`;
    const parsedUrl = new URL(req.url, baseUrl);
    const pathname = parsedUrl.pathname;

    if (pathname === "/") {
      sendText(
        res,
        200,
        `Eklenti çalışıyor.\nNuvio'ya eklenecek adres:\n${baseUrl}/manifest.json`
      );
      return;
    }

    if (pathname === "/manifest.json") {
      sendJson(res, 200, MANIFEST, 3600);
      return;
    }

    const subMatch = pathname.match(
      /^\/subtitles\/(movie|series)\/([^/]+?)(?:\/([^/]+?))?\.json$/
    );
    if (subMatch) {
      const [, type, rawId, extra] = subMatch;
      const allSubs = await fetchOpenSubtitles(type, rawId, extra);

      const trSubs = allSubs.filter(
        (s) =>
          s &&
          s.url &&
          isAllowedSubtitleUrl(s.url) &&
          (s.lang === "tur" || s.lang === "tr")
      );
      const enSubs = allSubs.filter(
        (s) =>
          s &&
          s.url &&
          isAllowedSubtitleUrl(s.url) &&
          (s.lang === "eng" || s.lang === "en")
      );

      const priorityIndexes = [
        [0, 0],
        [1, 0],
        [0, 1],
        [2, 0],
        [1, 1]
      ];

      const pairs = [];
      for (const [ti, ei] of priorityIndexes) {
        if (trSubs[ti] && enSubs[ei]) {
          pairs.push([trSubs[ti], enSubs[ei]]);
        }
        if (pairs.length >= 4) break;
      }

      const subtitles = pairs.map(([tr, en], idx) => ({
        id: `nuvio-dual-${idx + 1}`,
        url: `${baseUrl}/merge.srt?u1=${encodeURIComponent(tr.url)}&u2=${encodeURIComponent(en.url)}`,
        lang: `Çift (TR+EN) #${idx + 1}`
      }));

      sendJson(res, 200, { subtitles }, 1800);
      return;
    }

    if (pathname === "/merge.srt") {
      const u1 = parsedUrl.searchParams.get("u1");
      const u2 = parsedUrl.searchParams.get("u2");

      if (!u1 || !u2 || !isAllowedSubtitleUrl(u1) || !isAllowedSubtitleUrl(u2)) {
        sendText(res, 400, "Geçersiz altyazı adresi.");
        return;
      }

      const [r1, r2] = await Promise.all([
        fetch(u1, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(9000) }),
        fetch(u2, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(9000) })
      ]);

      if (!r1.ok || !r2.ok) {
        sendText(res, 502, "Altyazılar indirilemedi.");
        return;
      }

      const [srt1, srt2] = await Promise.all([r1.text(), r2.text()]);
      const merged = mergeSrt(srt1, srt2);
      sendText(res, 200, merged, 86400);
      return;
    }

    sendText(res, 404, "Bulunamadı.");
  } catch {
    sendText(res, 500, "Sunucu hatası.");
  }
};