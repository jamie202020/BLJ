// ===== Besucher-Statistik =====
// Meldet dem Server, wenn jemand auf ein Auto klickt,
// und schickt Bildschirmgrösse, Sprache und Zeitzone mit.
// Die Auswertung siehst du unter /admin.

(function () {
    function senden(daten) {
        daten.seite = location.pathname + location.search;
        daten.herkunft = document.referrer;
        daten.sprache = navigator.language;
        daten.bildschirm = screen.width + "x" + screen.height;
        try {
            daten.zeitzone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch (e) { // alter Browser
        }

        const text = JSON.stringify(daten);
        if (navigator.sendBeacon) {
            navigator.sendBeacon("/api/ereignis", new Blob([text], { type: "application/json" }));
        } else {
            fetch("/api/ereignis", { method: "POST", body: text, keepalive: true, headers: { "Content-Type": "application/json" } });
        }
    }

    // Einmal pro Seite: Infos über den Besucher
    senden({ art: "info" });

    // Klick auf eine Auto-Karte (funktioniert auch für Karten, die später eingefügt werden)
    document.addEventListener("click", function (ereignis) {
        const link = ereignis.target.closest("a[href*='auto.html']");
        if (!link) return;
        const id = new URL(link.href, location.href).searchParams.get("id");
        senden({ art: "klick", auto: id });
    });
})();
