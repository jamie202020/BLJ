// ===== Besucher-Statistik =====
// Meldet dem Server, was ein Besucher macht: welche Seite er öffnet,
// worauf er klickt, wie weit er scrollt und wie lange er bleibt.
// Formulare werden nicht beim Tippen gespeichert, sondern nur das
// abgeschickte Kontaktformular (als Anfrage für den Admin-Bereich).
// Die Auswertung (auch live) siehst du unter /admin.

(function () {
    function neueId() {
        return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    }

    // besucher = dieselbe Person bei späteren Besuchen, sitzung = dieser eine Besuch
    let besucher, sitzung;
    try {
        besucher = localStorage.getItem("vg_besucher") || neueId();
        localStorage.setItem("vg_besucher", besucher);
    } catch (e) { besucher = neueId(); }
    try {
        sitzung = sessionStorage.getItem("vg_sitzung") || neueId();
        sessionStorage.setItem("vg_sitzung", sitzung);
    } catch (e) { sitzung = neueId(); }

    const start = Date.now();

    function senden(daten) {
        daten.besucher = besucher;
        daten.sitzung = sitzung;
        daten.seite = location.pathname + location.search;
        daten.titel = document.title;
        daten.herkunft = document.referrer;
        daten.sprache = navigator.language;
        daten.bildschirm = screen.width + "x" + screen.height;
        try {
            daten.zeitzone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch (e) { // alter Browser
        }
        if (!daten.auto) daten.auto = new URLSearchParams(location.search).get("id");

        const text = JSON.stringify(daten);
        if (navigator.sendBeacon) {
            navigator.sendBeacon("/api/ereignis", new Blob([text], { type: "application/json" }));
        } else {
            fetch("/api/ereignis", { method: "POST", body: text, keepalive: true, headers: { "Content-Type": "application/json" } });
        }
    }

    // Seite geöffnet (kurz warten, damit der Seitentitel schon stimmt)
    setTimeout(function () { senden({ art: "aufruf" }); }, 300);

    // Klicks auf Links, Knöpfe und Auto-Karten
    document.addEventListener("click", function (ereignis) {
        const ziel = ereignis.target.closest("a, button, input[type=submit], .karte, video");
        if (!ziel) return;
        // Nur die erste Zeile des Textes, z. B. bei einer Auto-Karte nur den Namen
        const zeilen = (ziel.innerText || ziel.value || ziel.getAttribute("aria-label") || "").split("\n");
        let text = (zeilen.find(function (z) { return z.trim(); }) || "").replace(/\s+/g, " ").trim();
        const bild = ziel.querySelector && ziel.querySelector("img");
        if (!text && bild) text = bild.alt;
        if (!text && ziel.tagName === "VIDEO") text = "Video";
        const daten = { art: "klick", details: text.slice(0, 120) || ziel.tagName.toLowerCase() };
        if (ziel.href) {
            const link = new URL(ziel.href, location.href);
            const autoId = link.pathname.endsWith("auto.html") ? link.searchParams.get("id") : null;
            if (autoId) daten.auto = autoId;
            else daten.details += " → " + (link.host === location.host ? link.pathname + link.search + link.hash : link.href);
        }
        senden(daten);
    }, true);

    // Kontaktformular abgeschickt: Anfrage an den Admin-Bereich melden
    // (das Formular wird danach ganz normal weiter verschickt)
    document.addEventListener("submit", function (ereignis) {
        const formular = ereignis.target;
        const felder = {};
        new FormData(formular).forEach(function (wert, name) {
            if (typeof wert === "string" && name !== "datenschutz") felder[name] = wert.slice(0, 2000);
        });
        // Bei Auswahllisten den sichtbaren Text nehmen (z. B. "Probefahrt" statt "probefahrt")
        formular.querySelectorAll("select").forEach(function (liste) {
            if (liste.name && liste.selectedIndex >= 0) felder[liste.name] = liste.options[liste.selectedIndex].text;
        });
        const name = [felder.vorname, felder.nachname].filter(Boolean).join(" ");
        senden({ art: "anfrage", details: (name || "Unbekannt") + (felder.thema ? " – " + felder.thema : ""), daten: felder });
    }, true);

    // Wie weit wurde gescrollt? (25 %, 50 %, 75 %, 100 %)
    const gemeldet = {};
    let wartet = false;
    window.addEventListener("scroll", function () {
        if (wartet) return;
        wartet = true;
        setTimeout(function () {
            wartet = false;
            const hoehe = document.documentElement.scrollHeight - window.innerHeight;
            if (hoehe <= 0) return;
            const prozent = Math.round(window.scrollY / hoehe * 100);
            [25, 50, 75, 100].forEach(function (stufe) {
                if (prozent >= stufe - 2 && !gemeldet[stufe]) {
                    gemeldet[stufe] = true;
                    senden({ art: "scroll", details: stufe + "%" });
                }
            });
        }, 400);
    }, { passive: true });

    // Lebenszeichen alle 15 Sekunden, damit wir wissen, wer gerade online ist
    setInterval(function () {
        if (document.visibilityState === "visible") senden({ art: "ping" });
    }, 15000);

    // Seite verlassen: wie lange war der Besucher hier?
    let verlassenGemeldet = false;
    window.addEventListener("pagehide", function () {
        if (verlassenGemeldet) return;
        verlassenGemeldet = true;
        senden({ art: "verlassen", details: Math.round((Date.now() - start) / 1000) + " s" });
    });
})();
