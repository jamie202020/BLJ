// ===== Detail-Seite: zeigt das angeklickte Auto =====
// Der Link auf der Karte sieht so aus: auto.html?id=bugatti-chiron
// Hier lesen wir die id aus der Adresse und holen die Daten aus autos.js.

const id = new URLSearchParams(location.search).get("id") || location.hash.slice(1);
const auto = autos[id];

if (auto) {
    // Texte und Bild einsetzen
    document.title = auto.name + " – VALTERRA Garage";
    document.getElementById("auto-name").textContent = auto.name;
    document.getElementById("auto-bild").src = "Images/" + auto.bild;
    document.getElementById("auto-bild").alt = auto.name;
    document.getElementById("auto-preis").textContent = auto.preis;
    document.getElementById("auto-text").textContent = auto.text;
    document.getElementById("auto-anfrage").href = "kontakt.html?auto=" + encodeURIComponent(auto.name);

    // 0-100 km/h ausrechnen: je mehr PS, desto schneller (Fantasie-Formel)
    const sprint = Math.max(1.5, 6 - auto.ps / 600).toFixed(1);

    // Zahlen zaehlen von 0 hoch
    hochzaehlen("auto-ps", auto.ps, 0);
    hochzaehlen("auto-kmh", auto.kmh, 0);
    hochzaehlen("auto-sprint", sprint, 1);
    hochzaehlen("auto-jahr", auto.jahr, 0, 1900);

    // Balken fuellen sich (das staerkste Auto hat 3000 PS, das schnellste 610 km/h)
    setTimeout(function () {
        document.getElementById("balken-ps").style.width = (auto.ps / 3000 * 100) + "%";
        document.getElementById("balken-kmh").style.width = (auto.kmh / 610 * 100) + "%";
    }, 300);

    // Andere Autos derselben Marke anzeigen
    const marke = auto.name.split(" ")[0].split("-")[0];
    const mehr = document.getElementById("mehr");
    for (const andereId in autos) {
        const anderes = autos[andereId];
        if (andereId !== id && anderes.name.startsWith(marke)) {
            mehr.innerHTML += '<a class="karte" href="auto.html?id=' + andereId + '">' +
                '<img src="Images/' + anderes.bild + '" alt="' + anderes.name + '">' +
                '<h3>' + anderes.name + '</h3>' +
                '<p class="preis">' + anderes.preis + '</p></a>';
        }
    }
    if (mehr.innerHTML === "") {
        mehr.outerHTML = "<p>Von dieser Marke haben wir nur dieses eine Auto – ein echtes Einzelstück.</p>";
    }
} else {
    document.getElementById("auto-text").textContent = "Dieses Auto gibt es nicht. Geh zurück zu allen Autos.";
}

// Zahl im Element mit dieser id von "start" bis "ziel" hochzaehlen
function hochzaehlen(elementId, ziel, kommastellen, start) {
    const element = document.getElementById(elementId);
    const von = start || 0;
    const dauer = 1500;
    const beginn = performance.now();
    function schritt(jetzt) {
        const anteil = Math.min((jetzt - beginn) / dauer, 1);
        element.textContent = (von + (ziel - von) * anteil).toFixed(kommastellen);
        if (anteil < 1) requestAnimationFrame(schritt);
    }
    requestAnimationFrame(schritt);
}
