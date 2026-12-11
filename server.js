// ===== VALTERRA Garage – Webserver mit Besucher-Statistik =====
// Liefert die Webseite aus (HTML, CSS, JS, Bilder) und speichert jeden Besuch
// in der MySQL-Datenbank. Die Statistik siehst du unter /admin.
//
// Umgebungsvariablen (in Railway unter BLJ → Variables):
//   MYSQL_URL       → Verbindung zur Datenbank, z. B. ${{MySQL.MYSQL_URL}}
//   ADMIN_PASSWORD  → Passwort für /admin (Benutzername: admin)
//   PORT            → setzt Railway automatisch

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

// ----- Datenbank -----
// Ohne MYSQL_URL (z. B. lokal zum Testen) speichern wir nur im Arbeitsspeicher.
let pool = null;
const speicher = [];

async function datenbankStarten() {
    if (!process.env.MYSQL_URL) {
        console.log("Keine MYSQL_URL gesetzt – Besuche werden nur im Arbeitsspeicher gezählt.");
        return;
    }
    const mysql = require("mysql2/promise");
    pool = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 5, timezone: "Z" });
    // Beim Start kurz warten, falls die Datenbank gerade erst hochfährt
    for (let versuch = 1; versuch <= 10; versuch++) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS besuche (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    zeit DATETIME(3) NOT NULL,
                    art VARCHAR(20) NOT NULL,
                    ip VARCHAR(64),
                    seite VARCHAR(255),
                    auto_id VARCHAR(64),
                    herkunft VARCHAR(500),
                    browser VARCHAR(500),
                    sprache VARCHAR(100),
                    bildschirm VARCHAR(20),
                    zeitzone VARCHAR(64),
                    INDEX (zeit), INDEX (ip), INDEX (auto_id)
                )`);
            console.log("Datenbank verbunden, Tabelle 'besuche' bereit.");
            return;
        } catch (fehler) {
            console.log(`Datenbank noch nicht bereit (Versuch ${versuch}/10): ${fehler.message}`);
            await new Promise((r) => setTimeout(r, 3000));
        }
    }
    console.log("Datenbank nicht erreichbar – Besuche werden nur im Arbeitsspeicher gezählt.");
    pool = null;
}

function kuerzen(text, max) {
    if (text === undefined || text === null) return null;
    return String(text).slice(0, max);
}

async function besuchSpeichern(eintrag) {
    const zeile = {
        zeit: new Date(),
        art: kuerzen(eintrag.art, 20),
        ip: kuerzen(eintrag.ip, 64),
        seite: kuerzen(eintrag.seite, 255),
        auto_id: kuerzen(eintrag.auto_id, 64),
        herkunft: kuerzen(eintrag.herkunft, 500),
        browser: kuerzen(eintrag.browser, 500),
        sprache: kuerzen(eintrag.sprache, 100),
        bildschirm: kuerzen(eintrag.bildschirm, 20),
        zeitzone: kuerzen(eintrag.zeitzone, 64),
    };
    if (!pool) {
        speicher.push(zeile);
        if (speicher.length > 5000) speicher.shift();
        return;
    }
    try {
        await pool.query("INSERT INTO besuche SET ?", [zeile]);
    } catch (fehler) {
        console.log("Konnte Besuch nicht speichern:", fehler.message);
    }
}

// ----- Hilfsfunktionen -----
function ipVon(req) {
    // Railway steht vor unserem Server und gibt die echte Besucher-IP weiter
    const weitergeleitet = req.headers["x-forwarded-for"];
    if (weitergeleitet) return weitergeleitet.split(",")[0].trim();
    if (req.headers["x-real-ip"]) return req.headers["x-real-ip"];
    return req.socket.remoteAddress;
}

function esc(text) {
    return String(text ?? "").replace(/[&<>"']/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[z]));
}

const TYPEN = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".woff2": "font/woff2",
};

// Diese Dateien gehören zum Server und dürfen nicht ausgeliefert werden
const GESPERRT = ["server.js", "package.json", "package-lock.json", "node_modules", ".git", ".gitignore", ".env"];

function dateiSenden(req, res, pfad) {
    fs.stat(pfad, (fehler, info) => {
        if (fehler || !info.isFile()) return nichtGefunden(res);
        const typ = TYPEN[path.extname(pfad).toLowerCase()] || "application/octet-stream";
        const groesse = info.size;
        const bereich = req.headers.range;
        // Videos brauchen "Range"-Anfragen, damit sie im Browser abspielen
        if (bereich) {
            const [start, ende] = bereich.replace(/bytes=/, "").split("-");
            const von = parseInt(start, 10) || 0;
            const bis = ende ? parseInt(ende, 10) : groesse - 1;
            if (von >= groesse || bis >= groesse || von > bis) {
                res.writeHead(416, { "Content-Range": "bytes *" + "/" + groesse });
                return res.end();
            }
            res.writeHead(206, {
                "Content-Type": typ,
                "Content-Range": `bytes ${von}-${bis}/${groesse}`,
                "Accept-Ranges": "bytes",
                "Content-Length": bis - von + 1,
            });
            return fs.createReadStream(pfad, { start: von, end: bis }).pipe(res);
        }
        // HTML-Seiten: Statistik-Skript automatisch einbauen
        if (typ.startsWith("text/html")) {
            let html = fs.readFileSync(pfad, "utf8");
            if (!html.includes("JS/tracking.js")) {
                html = html.replace("</head>", '    <script src="JS/tracking.js" defer></script>\n</head>');
            }
            const inhalt = Buffer.from(html);
            res.writeHead(200, { "Content-Type": typ, "Content-Length": inhalt.length, "Cache-Control": "no-cache" });
            return res.end(req.method === "HEAD" ? undefined : inhalt);
        }
        res.writeHead(200, {
            "Content-Type": typ,
            "Content-Length": groesse,
            "Accept-Ranges": "bytes",
            "Cache-Control": typ.startsWith("text/html") ? "no-cache" : "public, max-age=3600",
        });
        if (req.method === "HEAD") return res.end();
        fs.createReadStream(pfad).pipe(res);
    });
}

function nichtGefunden(res) {
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<h1>404 – Seite nicht gefunden</h1><p><a href="/">Zur Startseite</a></p>');
}

function passwortRichtig(req) {
    if (!ADMIN_PASSWORD) return false;
    const kopf = req.headers.authorization || "";
    if (!kopf.startsWith("Basic ")) return false;
    const [name, ...rest] = Buffer.from(kopf.slice(6), "base64").toString().split(":");
    const eingabe = Buffer.from(rest.join(":"));
    const richtig = Buffer.from(ADMIN_PASSWORD);
    return name === "admin" && eingabe.length === richtig.length && crypto.timingSafeEqual(eingabe, richtig);
}

function bodyLesen(req) {
    return new Promise((resolve) => {
        let daten = "";
        req.on("data", (teil) => {
            daten += teil;
            if (daten.length > 5000) req.destroy();
        });
        req.on("end", () => {
            try { resolve(JSON.parse(daten || "{}")); } catch { resolve({}); }
        });
        req.on("error", () => resolve({}));
    });
}

// ----- Statistik lesen -----
async function statistikHolen() {
    if (!pool) {
        const alle = [...speicher].reverse();
        const zaehlen = (feld, filter) => {
            const z = {};
            for (const b of alle) if (b[feld] && (!filter || filter(b))) z[b[feld]] = (z[b[feld]] || 0) + 1;
            return Object.entries(z).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([wert, anzahl]) => ({ wert, anzahl }));
        };
        const heute = new Date().toISOString().slice(0, 10);
        return {
            gesamt: alle.filter((b) => b.art === "aufruf").length,
            heute: alle.filter((b) => b.art === "aufruf" && b.zeit.toISOString().startsWith(heute)).length,
            ips: new Set(alle.map((b) => b.ip)).size,
            klicks: alle.filter((b) => b.art === "klick").length,
            autos: zaehlen("auto_id", (b) => b.art === "klick"),
            topIps: zaehlen("ip"),
            letzte: alle.slice(0, 300),
        };
    }
    const [[g]] = await pool.query("SELECT COUNT(*) AS n FROM besuche WHERE art = 'aufruf'");
    const [[h]] = await pool.query("SELECT COUNT(*) AS n FROM besuche WHERE art = 'aufruf' AND zeit >= UTC_DATE()");
    const [[i]] = await pool.query("SELECT COUNT(DISTINCT ip) AS n FROM besuche");
    const [[k]] = await pool.query("SELECT COUNT(*) AS n FROM besuche WHERE art = 'klick'");
    const [autos] = await pool.query("SELECT auto_id AS wert, COUNT(*) AS anzahl FROM besuche WHERE art = 'klick' AND auto_id IS NOT NULL GROUP BY auto_id ORDER BY anzahl DESC LIMIT 15");
    const [topIps] = await pool.query("SELECT ip AS wert, COUNT(*) AS anzahl FROM besuche GROUP BY ip ORDER BY anzahl DESC LIMIT 15");
    const [letzte] = await pool.query("SELECT * FROM besuche ORDER BY id DESC LIMIT 300");
    return { gesamt: g.n, heute: h.n, ips: i.n, klicks: k.n, autos, topIps, letzte };
}

function zeitSchweiz(datum) {
    return new Date(datum).toLocaleString("de-CH", { timeZone: "Europe/Zurich" });
}

async function adminSeite(res) {
    const s = await statistikHolen();
    const liste = (eintraege) => eintraege.length
        ? eintraege.map((e) => `<tr><td>${esc(e.wert)}</td><td class="zahl">${e.anzahl}</td></tr>`).join("")
        : '<tr><td colspan="2" class="leer">Noch keine Daten</td></tr>';
    const zeilen = s.letzte.map((b) => `
        <tr class="${b.art === "klick" ? "klick" : ""}">
            <td>${esc(zeitSchweiz(b.zeit))}</td>
            <td>${b.art === "klick" ? "🖱️ Klick" : "👁️ Aufruf"}</td>
            <td class="ip">${esc(b.ip)}</td>
            <td>${esc(b.seite)}</td>
            <td><strong>${esc(b.auto_id)}</strong></td>
            <td>${esc(b.bildschirm)}</td>
            <td>${esc(b.zeitzone)}</td>
            <td class="klein">${esc(b.herkunft)}</td>
            <td class="klein">${esc(b.browser)}</td>
        </tr>`).join("");

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`<!DOCTYPE html>
<html lang="de"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="refresh" content="15">
<title>Besucher-Statistik – VALTERRA Garage</title>
<style>
  body { background:#0b0b0b; color:#eee; font-family: Montserrat, system-ui, sans-serif; margin:0; padding:24px; }
  h1 { color:#d4af37; margin:0 0 4px; } h2 { color:#d4af37; font-size:1.1rem; margin:28px 0 10px; }
  .hinweis { color:#999; font-size:.85rem; margin:0 0 20px; }
  .kacheln { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; }
  .kachel { background:#151515; border:1px solid #3a3020; border-radius:10px; padding:16px; }
  .kachel b { display:block; font-size:2rem; color:#d4af37; } .kachel span { color:#aaa; font-size:.85rem; }
  .zwei { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:20px; }
  table { width:100%; border-collapse:collapse; font-size:.85rem; background:#121212; }
  th, td { text-align:left; padding:7px 9px; border-bottom:1px solid #222; vertical-align:top; }
  th { color:#d4af37; background:#181818; position:sticky; top:0; }
  .zahl { text-align:right; } .leer { color:#777; }
  .ip { font-family: ui-monospace, monospace; color:#9fd3ff; }
  .klein { color:#888; font-size:.75rem; max-width:260px; word-break:break-all; }
  tr.klick td { background:#1d1808; }
  .tabelle { overflow-x:auto; max-height:70vh; overflow-y:auto; border:1px solid #222; border-radius:8px; }
  a { color:#d4af37; }
</style></head><body>
<h1>Besucher-Statistik</h1>
<p class="hinweis">Aktualisiert sich alle 15 Sekunden · Zeiten in Schweizer Zeit · <a href="/admin/export.csv">Als CSV herunterladen</a></p>
<div class="kacheln">
  <div class="kachel"><b>${s.gesamt}</b><span>Seitenaufrufe gesamt</span></div>
  <div class="kachel"><b>${s.heute}</b><span>Aufrufe heute</span></div>
  <div class="kachel"><b>${s.ips}</b><span>Verschiedene IP-Adressen</span></div>
  <div class="kachel"><b>${s.klicks}</b><span>Klicks auf Autos</span></div>
</div>
<div class="zwei">
  <div><h2>Meistgeklickte Autos</h2><table><tr><th>Auto</th><th class="zahl">Klicks</th></tr>${liste(s.autos)}</table></div>
  <div><h2>Aktivste IP-Adressen</h2><table><tr><th>IP</th><th class="zahl">Einträge</th></tr>${liste(s.topIps)}</table></div>
</div>
<h2>Letzte 300 Ereignisse</h2>
<div class="tabelle"><table>
<tr><th>Zeit</th><th>Art</th><th>IP</th><th>Seite</th><th>Auto</th><th>Bildschirm</th><th>Zeitzone</th><th>Kam von</th><th>Browser</th></tr>
${zeilen || '<tr><td colspan="9" class="leer">Noch keine Besuche</td></tr>'}
</table></div>
</body></html>`);
}

async function csvExport(res) {
    const zeilen = pool ? (await pool.query("SELECT * FROM besuche ORDER BY id DESC"))[0] : [...speicher].reverse();
    const felder = ["zeit", "art", "ip", "seite", "auto_id", "bildschirm", "zeitzone", "sprache", "herkunft", "browser"];
    const zelle = (w) => {
        let t = w instanceof Date ? zeitSchweiz(w) : String(w ?? "");
        if (/^[=+\-@]/.test(t)) t = "'" + t; // schützt vor Formeln in Excel
        return '"' + t.replace(/"/g, '""') + '"';
    };
    const csv = "﻿" + [felder.join(";"), ...zeilen.map((z) => felder.map((f) => zelle(z[f])).join(";"))].join("\n");
    res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="besuche.csv"',
    });
    res.end(csv);
}

// ----- Der eigentliche Server -----
const server = http.createServer(async (req, res) => {
    try {
        const url = new URL(req.url, "http://localhost");
        let pfad = decodeURIComponent(url.pathname);

        // Statistik (mit Passwort)
        if (pfad === "/admin" || pfad === "/admin/" || pfad === "/admin/export.csv") {
            if (!ADMIN_PASSWORD) {
                res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
                return res.end("Die Statistik ist aus. Setze in Railway die Variable ADMIN_PASSWORD.");
            }
            if (!passwortRichtig(req)) {
                res.writeHead(401, { "WWW-Authenticate": 'Basic realm="VALTERRA Statistik", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8" });
                return res.end("Passwort nötig.");
            }
            return pfad.endsWith(".csv") ? csvExport(res) : adminSeite(res);
        }

        // Klicks und Zusatzinfos aus dem Browser (JS/tracking.js)
        if (pfad === "/api/ereignis" && req.method === "POST") {
            const daten = await bodyLesen(req);
            const art = daten.art === "klick" ? "klick" : "info";
            await besuchSpeichern({
                art,
                ip: ipVon(req),
                seite: daten.seite,
                auto_id: daten.auto,
                herkunft: daten.herkunft,
                browser: req.headers["user-agent"],
                sprache: daten.sprache,
                bildschirm: daten.bildschirm,
                zeitzone: daten.zeitzone,
            });
            res.writeHead(204);
            return res.end();
        }

        if (req.method !== "GET" && req.method !== "HEAD") {
            res.writeHead(405);
            return res.end();
        }

        // Normale Dateien der Webseite
        if (pfad.endsWith("/")) pfad += "index.html";
        const erstesStueck = pfad.split("/")[1] || "";
        if (GESPERRT.includes(erstesStueck)) return nichtGefunden(res);
        const datei = path.join(ROOT, path.normalize(pfad));
        if (!datei.startsWith(ROOT + path.sep)) return nichtGefunden(res);

        // Jeden Aufruf einer HTML-Seite speichern
        if (datei.endsWith(".html") && fs.existsSync(datei)) {
            besuchSpeichern({
                art: "aufruf",
                ip: ipVon(req),
                seite: pfad + url.search,
                auto_id: url.searchParams.get("id"),
                herkunft: req.headers.referer,
                browser: req.headers["user-agent"],
                sprache: req.headers["accept-language"],
            });
        }
        dateiSenden(req, res, datei);
    } catch (fehler) {
        console.log("Fehler:", fehler);
        if (!res.headersSent) res.writeHead(500);
        res.end();
    }
});

datenbankStarten().finally(() => {
    server.listen(PORT, () => console.log(`VALTERRA Garage läuft auf Port ${PORT}`));
});
