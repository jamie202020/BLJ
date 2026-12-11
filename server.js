// ===== VALTERRA Garage – Webserver mit Live-Besucher-Statistik =====
// Liefert die Webseite aus und speichert, was Besucher machen
// (Seitenaufrufe, Klicks, Scrollen, Verweildauer) in der MySQL-Datenbank.
// Die Auswertung siehst du unter /admin – mit Live-Ansicht.
//
// Umgebungsvariablen (in Railway unter BLJ -> Variables):
//   MYSQL_URL       -> Verbindung zur Datenbank, z. B. ${{MySQL.MYSQL_URL}}
//   ADMIN_PASSWORD  -> Passwort für /admin (Benutzername: admin)
//   PORT            -> setzt Railway automatisch

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ARTEN = ["aufruf", "klick", "scroll", "verlassen", "anfrage"];

// ----- Datenbank -----
// Ohne MYSQL_URL (z. B. lokal zum Testen) speichern wir nur im Arbeitsspeicher.
let pool = null;
const speicher = [];

const SPALTEN = {
    besucher_id: "VARCHAR(40)",
    sitzung: "VARCHAR(40)",
    titel: "VARCHAR(255)",
    details: "VARCHAR(500)",
    geraet: "VARCHAR(100)",
    daten: "TEXT", // Inhalt des Kontaktformulars
};

async function datenbankStarten() {
    if (!process.env.MYSQL_URL) {
        console.log("Keine MYSQL_URL gesetzt - Besuche werden nur im Arbeitsspeicher gezählt.");
        return;
    }
    const mysql = require("mysql2/promise");
    // Railways MySQL verlangt beim Login den öffentlichen Schlüssel des Servers.
    // Das erlauben wir nur im privaten Railway-Netz (*.railway.internal).
    const privatesNetz = new URL(process.env.MYSQL_URL).hostname.endsWith(".railway.internal");
    pool = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 5, timezone: "Z", allowPublicKeyRetrieval: privatesNetz });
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
                ) DEFAULT CHARSET=utf8mb4`);
            // Neue Spalten nachrüsten, falls die Tabelle schon von früher existiert
            const [vorhanden] = await pool.query(
                "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'besuche'");
            const namen = vorhanden.map((s) => s.name);
            for (const [spalte, typ] of Object.entries(SPALTEN)) {
                if (!namen.includes(spalte)) {
                    await pool.query(`ALTER TABLE besuche ADD COLUMN ${spalte} ${typ}`);
                    if (spalte === "sitzung") await pool.query("ALTER TABLE besuche ADD INDEX (sitzung)");
                }
            }
            console.log("Datenbank verbunden, Tabelle 'besuche' bereit.");
            return;
        } catch (fehler) {
            console.log(`Datenbank noch nicht bereit (Versuch ${versuch}/10): ${fehler.message}`);
            await new Promise((r) => setTimeout(r, 3000));
        }
    }
    console.log("Datenbank nicht erreichbar - Besuche werden nur im Arbeitsspeicher gezählt.");
    pool = null;
}

function kuerzen(text, max) {
    if (text === undefined || text === null || text === "") return null;
    return String(text).slice(0, max);
}

async function ereignisSpeichern(e) {
    const zeile = {
        zeit: new Date(),
        art: kuerzen(e.art, 20),
        ip: kuerzen(e.ip, 64),
        besucher_id: kuerzen(e.besucher_id, 40),
        sitzung: kuerzen(e.sitzung, 40),
        seite: kuerzen(e.seite, 255),
        titel: kuerzen(e.titel, 255),
        auto_id: kuerzen(e.auto_id, 64),
        details: kuerzen(e.details, 500),
        herkunft: kuerzen(e.herkunft, 500),
        browser: kuerzen(e.browser, 500),
        geraet: kuerzen(e.geraet, 100),
        sprache: kuerzen(e.sprache, 100),
        bildschirm: kuerzen(e.bildschirm, 20),
        zeitzone: kuerzen(e.zeitzone, 64),
        daten: kuerzen(e.daten, 5000),
    };
    if (pool) {
        try {
            const [ergebnis] = await pool.query("INSERT INTO besuche SET ?", [zeile]);
            zeile.id = ergebnis.insertId;
        } catch (fehler) {
            console.log("Konnte Ereignis nicht speichern:", fehler.message);
        }
    } else {
        zeile.id = speicher.length + 1;
        speicher.push(zeile);
        if (speicher.length > 20000) speicher.shift();
    }
    return zeile;
}

// ----- Gerät und Browser aus dem "User-Agent" erkennen -----
function geraetErkennen(ua) {
    ua = ua || "";
    let typ = "Computer";
    if (/iPad|Tablet/i.test(ua)) typ = "Tablet";
    else if (/Mobi|iPhone|Android/i.test(ua)) typ = "Handy";
    let system = "Unbekannt";
    if (/iPhone|iPad|iOS/i.test(ua)) system = "iOS";
    else if (/Android/i.test(ua)) system = "Android";
    else if (/Windows/i.test(ua)) system = "Windows";
    else if (/Mac OS X|Macintosh/i.test(ua)) system = "macOS";
    else if (/Linux/i.test(ua)) system = "Linux";
    let browser = "Anderer";
    if (/Edg\//.test(ua)) browser = "Edge";
    else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
    else if (/Firefox\//.test(ua)) browser = "Firefox";
    else if (/Chrome\//.test(ua)) browser = "Chrome";
    else if (/Safari\//.test(ua)) browser = "Safari";
    if (/bot|crawl|spider|curl|wget|python|headless/i.test(ua)) typ = "Bot";
    return `${typ} · ${system} · ${browser}`;
}

// ----- Live: wer ist gerade online, und wer schaut zu? -----
const online = new Map(); // sitzung -> Infos
const zuschauer = new Set(); // offene Live-Verbindungen der Admin-Seite

function liveSenden(typ, daten) {
    const nachricht = `event: ${typ}\ndata: ${JSON.stringify(daten)}\n\n`;
    for (const res of zuschauer) res.write(nachricht);
}

function onlineListe() {
    const jetzt = Date.now();
    const liste = [];
    for (const [sitzung, b] of online) {
        if (jetzt - b.zuletzt > 45000) online.delete(sitzung);
        else liste.push({ sitzung, ...b });
    }
    return liste.sort((a, b) => b.zuletzt - a.zuletzt);
}

function onlineAktualisieren(e) {
    if (!e.sitzung) return;
    const b = online.get(e.sitzung) || {
        ip: e.ip, besucher_id: e.besucher_id, geraet: e.geraet, seit: Date.now(), seiten: 0, klicks: 0,
    };
    b.zuletzt = Date.now();
    b.ip = e.ip;
    if (e.seite) b.seite = e.seite;
    if (e.titel) b.titel = e.titel;
    if (e.art === "aufruf") b.seiten++;
    if (e.art === "klick") {
        b.klicks++;
        b.letzterKlick = e.details;
    }
    online.set(e.sitzung, b);
}

setInterval(() => liveSenden("online", onlineListe()), 5000);
setInterval(() => { for (const res of zuschauer) res.write(": ping\n\n"); }, 20000);

// ----- Hilfsfunktionen -----
function ipVon(req) {
    // Railway steht vor unserem Server und gibt die echte Besucher-IP weiter
    const weitergeleitet = req.headers["x-forwarded-for"];
    if (weitergeleitet) return weitergeleitet.split(",")[0].trim();
    if (req.headers["x-real-ip"]) return req.headers["x-real-ip"];
    return req.socket.remoteAddress;
}

// Schutz gegen Spam: höchstens 120 Ereignisse pro Minute und IP
const zaehler = new Map();
function zuViele(ip) {
    const minute = Math.floor(Date.now() / 60000);
    const z = zaehler.get(ip);
    if (!z || z.minute !== minute) {
        if (zaehler.size > 5000) zaehler.clear();
        zaehler.set(ip, { minute, anzahl: 1 });
        return false;
    }
    z.anzahl++;
    return z.anzahl > 120;
}

const TYPEN = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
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

// Diese Dateien gehören zum Server und dürfen nicht öffentlich ausgeliefert werden
const GESPERRT = ["server.js", "package.json", "package-lock.json", "node_modules", ".git", ".gitignore", ".env", "admin"];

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
        // HTML-Seiten: Statistik-Skript automatisch einbauen (nicht im Admin-Bereich)
        if (typ.startsWith("text/html")) {
            let html = fs.readFileSync(pfad, "utf8");
            const istAdmin = pfad.startsWith(path.join(ROOT, "admin") + path.sep);
            if (!istAdmin && !html.includes("JS/tracking.js")) {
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
            "Cache-Control": typ.includes("javascript") ? "no-cache" : "public, max-age=3600",
        });
        if (req.method === "HEAD") return res.end();
        fs.createReadStream(pfad).pipe(res);
    });
}

function nichtGefunden(res) {
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<h1>404 - Seite nicht gefunden</h1><p><a href="/">Zur Startseite</a></p>');
}

function json(res, daten) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(daten));
}

function passwortRichtig(req) {
    if (!ADMIN_PASSWORD) return false;
    const kopf = req.headers.authorization || "";
    if (!kopf.startsWith("Basic ")) return false;
    const [name, ...rest] = Buffer.from(kopf.slice(6), "base64").toString().split(":");
    const eingabe = crypto.createHash("sha256").update(rest.join(":")).digest();
    const richtig = crypto.createHash("sha256").update(ADMIN_PASSWORD).digest();
    return name === "admin" && crypto.timingSafeEqual(eingabe, richtig);
}

function bodyLesen(req) {
    return new Promise((resolve) => {
        let daten = "";
        req.on("data", (teil) => {
            daten += teil;
            if (daten.length > 20000) req.destroy();
        });
        req.on("end", () => {
            try { resolve(JSON.parse(daten || "{}")); } catch { resolve({}); }
        });
        req.on("error", () => resolve({}));
    });
}

// ----- Daten für die Admin-Seite -----
async function letzteEreignisse(anzahl) {
    if (pool) {
        const [zeilen] = await pool.query("SELECT * FROM besuche ORDER BY id DESC LIMIT ?", [anzahl]);
        return zeilen;
    }
    return speicher.slice(-anzahl).reverse();
}

function istFremd(herkunft) {
    return herkunft && !/railway\.app|localhost/.test(herkunft);
}

async function uebersicht() {
    const ereignisse = await letzteEreignisse(20000);
    const tagVon = (d) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
    const heute = tagVon(Date.now());

    const zaehlen = (filter, schluessel) => {
        const z = {};
        for (const e of ereignisse) {
            if (!filter(e)) continue;
            const k = schluessel(e);
            if (k) z[k] = (z[k] || 0) + 1;
        }
        return Object.entries(z).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([wert, anzahl]) => ({ wert, anzahl }));
    };

    // Besuche pro Tag (letzte 14 Tage)
    const tage = [];
    for (let i = 13; i >= 0; i--) tage.push({ tag: tagVon(Date.now() - i * 86400000), aufrufe: 0, besucher: new Set() });
    const tagIndex = Object.fromEntries(tage.map((t, i) => [t.tag, i]));
    for (const e of ereignisse) {
        if (e.art !== "aufruf") continue;
        const i = tagIndex[tagVon(e.zeit)];
        if (i !== undefined) {
            tage[i].aufrufe++;
            tage[i].besucher.add(e.besucher_id || e.ip);
        }
    }

    // Sitzungen (= ein Besuch von einer Person)
    const sitzungen = new Map();
    for (const e of ereignisse) {
        if (!e.sitzung) continue;
        let s = sitzungen.get(e.sitzung);
        if (!s) {
            s = { sitzung: e.sitzung, ip: e.ip, besucher_id: e.besucher_id, geraet: e.geraet, ende: e.zeit, start: e.zeit,
                seiten: 0, klicks: 0, autos: new Set(), herkunft: null, sekunden: 0 };
            sitzungen.set(e.sitzung, s);
        }
        s.start = e.zeit; // Liste ist neueste zuerst, also wird start immer früher
        if (e.art === "aufruf") s.seiten++;
        if (e.art === "klick") s.klicks++;
        if (e.auto_id) s.autos.add(e.auto_id);
        if (istFremd(e.herkunft)) s.herkunft = e.herkunft;
        if (e.art === "verlassen") s.sekunden += parseInt(e.details, 10) || 0;
    }

    const aufrufe = ereignisse.filter((e) => e.art === "aufruf");
    const aufrufeHeute = aufrufe.filter((e) => tagVon(e.zeit) === heute);
    return {
        kacheln: {
            online: onlineListe().length,
            heute: aufrufeHeute.length,
            besucherHeute: new Set(aufrufeHeute.map((e) => e.besucher_id || e.ip)).size,
            aufrufe: aufrufe.length,
            besucher: new Set(aufrufe.map((e) => e.besucher_id || e.ip)).size,
            ips: new Set(ereignisse.map((e) => e.ip)).size,
            klicks: ereignisse.filter((e) => e.art === "klick").length,
            anfragen: ereignisse.filter((e) => e.art === "anfrage").length,
        },
        anfragen: ereignisse.filter((e) => e.art === "anfrage").slice(0, 50),
        tage: tage.map((t) => ({ tag: t.tag, aufrufe: t.aufrufe, besucher: t.besucher.size })),
        autos: zaehlen((e) => e.auto_id && e.art === "aufruf", (e) => e.auto_id),
        seiten: zaehlen((e) => e.art === "aufruf", (e) => (e.seite || "").split("?")[0] || "/"),
        geraete: zaehlen((e) => e.art === "aufruf", (e) => (e.geraet || "Unbekannt").split(" · ")[0]),
        browser: zaehlen((e) => e.art === "aufruf", (e) => (e.geraet || "").split(" · ")[2]),
        ips: zaehlen((e) => e.art === "aufruf", (e) => e.ip),
        herkunft: zaehlen((e) => e.art === "aufruf" && istFremd(e.herkunft), (e) => { try { return new URL(e.herkunft).hostname; } catch { return null; } }),
        sitzungen: [...sitzungen.values()].slice(0, 150).map((s) => ({ ...s, autos: [...s.autos] })),
        letzte: ereignisse.filter((e) => ARTEN.includes(e.art)).slice(0, 100),
        online: onlineListe(),
    };
}

async function sitzungHolen(id) {
    if (pool) {
        const [zeilen] = await pool.query("SELECT * FROM besuche WHERE sitzung = ? ORDER BY id ASC LIMIT 1000", [id]);
        return zeilen;
    }
    return speicher.filter((e) => e.sitzung === id);
}

function zeitSchweiz(datum) {
    return new Date(datum).toLocaleString("de-CH", { timeZone: "Europe/Zurich" });
}

async function csvExport(res) {
    const zeilen = pool ? (await pool.query("SELECT * FROM besuche ORDER BY id DESC"))[0] : [...speicher].reverse();
    const felder = ["zeit", "art", "ip", "besucher_id", "sitzung", "seite", "titel", "auto_id", "details", "geraet", "bildschirm", "zeitzone", "sprache", "herkunft", "browser"];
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

        // Admin-Bereich (mit Passwort)
        if (pfad === "/admin" || pfad.startsWith("/admin/")) {
            if (!ADMIN_PASSWORD) {
                res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
                return res.end("Die Statistik ist aus. Setze in Railway die Variable ADMIN_PASSWORD.");
            }
            if (!passwortRichtig(req)) {
                res.writeHead(401, { "WWW-Authenticate": 'Basic realm="VALTERRA Statistik", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8" });
                return res.end("Passwort nötig. Benutzername: admin");
            }
            if (pfad === "/admin" || pfad === "/admin/") return dateiSenden(req, res, path.join(ROOT, "admin", "index.html"));
            if (pfad === "/admin/api/uebersicht") return json(res, await uebersicht());
            if (pfad === "/admin/api/sitzung") return json(res, await sitzungHolen(url.searchParams.get("id") || ""));
            if (pfad === "/admin/export.csv") return csvExport(res);
            if (pfad === "/admin/live") {
                res.writeHead(200, {
                    "Content-Type": "text/event-stream",
                    "Cache-Control": "no-cache, no-transform",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                });
                res.write(`event: online\ndata: ${JSON.stringify(onlineListe())}\n\n`);
                zuschauer.add(res);
                req.on("close", () => zuschauer.delete(res));
                return;
            }
            return nichtGefunden(res);
        }

        // Ereignisse aus dem Browser der Besucher (JS/tracking.js)
        if (pfad === "/api/ereignis" && req.method === "POST") {
            const d = await bodyLesen(req);
            const ip = ipVon(req);
            res.writeHead(204);
            res.end();
            if (zuViele(ip)) return;
            const ua = req.headers["user-agent"];
            const e = {
                art: d.art, ip, besucher_id: d.besucher, sitzung: d.sitzung, seite: d.seite, titel: d.titel,
                auto_id: d.auto, details: d.details, herkunft: d.herkunft, browser: ua, geraet: geraetErkennen(ua),
                sprache: d.sprache, bildschirm: d.bildschirm, zeitzone: d.zeitzone,
                daten: d.art === "anfrage" && d.daten ? JSON.stringify(d.daten) : null,
            };
            onlineAktualisieren(e);
            if (!ARTEN.includes(d.art)) return; // "ping" zählt nur für "gerade online"
            const gespeichert = await ereignisSpeichern(e);
            liveSenden("ereignis", gespeichert);
            return;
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
