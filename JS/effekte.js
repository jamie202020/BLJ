// ===== VALTERRA Garage: Effekte =====
// Diese Datei wird in jede Seite geladen und baut alle Effekte ein.

const istComputer = window.matchMedia("(pointer: fine)").matches;

// 1. Intro: Logo zoomt herein, dann geht ein Vorhang auf (nur beim ersten Besuch)
let introGesehen = false;
try { introGesehen = sessionStorage.getItem("introGesehen"); } catch (fehler) {}
if (!introGesehen) {
    const intro = document.createElement("div");
    intro.id = "intro";
    intro.innerHTML = '<span></span><img src="Images/logo-gross.png" alt="VALTERRA Garage"><div></div><span></span>';
    document.body.appendChild(intro);
    try { sessionStorage.setItem("introGesehen", "ja"); } catch (fehler) {}
    setTimeout(function () { intro.classList.add("weg"); }, 2500);
    setTimeout(function () { intro.remove(); }, 4000);
}

// 2. Goldfunken und Sternschnuppen im Hintergrund
const leinwand = document.createElement("canvas");
leinwand.id = "funken";
document.body.appendChild(leinwand);
const stift = leinwand.getContext("2d");
let funken = [];
let sternschnuppe = null;

function groesseAnpassen() {
    leinwand.width = innerWidth;
    leinwand.height = innerHeight;
}
groesseAnpassen();
addEventListener("resize", groesseAnpassen);

function neuerFunke(x, y, klick) {
    return {
        x: x,
        y: y,
        dx: (Math.random() - 0.5) * (klick ? 10 : 0.5),
        dy: klick ? (Math.random() - 0.5) * 10 : -Math.random() - 0.3,
        groesse: Math.random() * 2.5 + 0.5,
        leben: klick ? 0.8 : 1,
        klick: klick
    };
}

for (let i = 0; i < 90; i++) {
    funken.push(neuerFunke(Math.random() * innerWidth, Math.random() * innerHeight, false));
}

function zeichnen() {
    stift.clearRect(0, 0, leinwand.width, leinwand.height);
    stift.shadowColor = "#FFD700";

    // Funken bewegen und zeichnen
    funken.forEach(function (f) {
        f.x += f.dx;
        f.y += f.dy;
        if (f.klick) f.dy += 0.15;          // Klick-Funken fallen wie Feuerwerk
        f.leben -= f.klick ? 0.015 : 0.003;
        if (!f.klick && (f.y < 0 || f.leben <= 0)) {
            Object.assign(f, neuerFunke(Math.random() * innerWidth, innerHeight + 10, false));
        }
        stift.beginPath();
        stift.arc(f.x, f.y, f.groesse, 0, Math.PI * 2);
        stift.fillStyle = "rgba(255, 215, 0, " + Math.max(0, f.leben * (0.5 + Math.random() * 0.5)) + ")";
        stift.shadowBlur = 10;
        stift.fill();
    });
    funken = funken.filter(function (f) { return !f.klick || f.leben > 0; });

    // Ab und zu fliegt eine goldene Sternschnuppe quer durchs Bild
    if (!sternschnuppe && Math.random() < 0.005) {
        sternschnuppe = { x: Math.random() * innerWidth, y: 0, laenge: 150 };
    }
    if (sternschnuppe) {
        const s = sternschnuppe;
        const verlauf = stift.createLinearGradient(s.x, s.y, s.x - s.laenge, s.y - s.laenge / 2);
        verlauf.addColorStop(0, "rgba(255, 255, 255, 1)");
        verlauf.addColorStop(1, "rgba(255, 215, 0, 0)");
        stift.strokeStyle = verlauf;
        stift.lineWidth = 2;
        stift.beginPath();
        stift.moveTo(s.x, s.y);
        stift.lineTo(s.x - s.laenge, s.y - s.laenge / 2);
        stift.stroke();
        s.x += 14;
        s.y += 7;
        if (s.x > innerWidth + 200 || s.y > innerHeight + 200) sternschnuppe = null;
    }
    requestAnimationFrame(zeichnen);
}
zeichnen();

// 3. Feuerwerk aus Goldfunken beim Klicken
document.addEventListener("click", function (e) {
    for (let i = 0; i < 40; i++) {
        funken.push(neuerFunke(e.clientX, e.clientY, true));
    }
});

// 4. Eigener Mauszeiger (nur am Computer): Goldpunkt, Ring und Lichtschein
if (istComputer) {
    const punkt = document.createElement("div");
    const ring = document.createElement("div");
    const licht = document.createElement("div");
    punkt.id = "zeiger-punkt";
    ring.id = "zeiger-ring";
    licht.id = "mauslicht";
    document.body.append(punkt, ring, licht);
    document.documentElement.classList.add("eigener-zeiger");

    let mausX = 0, mausY = 0, ringX = 0, ringY = 0;
    document.addEventListener("mousemove", function (e) {
        mausX = e.clientX;
        mausY = e.clientY;
        punkt.style.left = licht.style.left = mausX + "px";
        punkt.style.top = licht.style.top = mausY + "px";
        // Ring wird gross ueber Links, Knoepfen und Autos
        ring.classList.toggle("gross", !!e.target.closest("a, button, input, select, textarea"));
    });
    // Der Ring folgt weich hinterher
    function ringFolgen() {
        ringX += (mausX - ringX) * 0.15;
        ringY += (mausY - ringY) * 0.15;
        ring.style.left = ringX + "px";
        ring.style.top = ringY + "px";
        requestAnimationFrame(ringFolgen);
    }
    ringFolgen();
}

// 5. Fortschrittsleiste oben und Goldrand an der Kopfzeile beim Scrollen
const leiste = document.createElement("div");
leiste.id = "fortschritt";
document.body.appendChild(leiste);
const kopfzeile = document.querySelector("header");
addEventListener("scroll", function () {
    const ganz = document.body.scrollHeight - innerHeight;
    leiste.style.width = (scrollY / ganz * 100) + "%";
    kopfzeile.classList.toggle("gescrollt", scrollY > 50);
});

// 6. Laufband mit allen Marken unter dem Video (nur Startseite)
const video = document.querySelector("video");
if (video) {
    const marken = "BUGATTI ✦ KOENIGSEGG ✦ LAMBORGHINI ✦ FERRARI ✦ PORSCHE ✦ ROLLS-ROYCE ✦ BENTLEY ✦ MAYBACH ✦ MERCEDES-AMG ✦ BMW M ✦ NISSAN ✦ FORD ✦ SALEEN ✦ ";
    const band = document.createElement("div");
    band.className = "laufband";
    band.innerHTML = "<p>" + marken + marken + "</p>";
    video.after(band);
}

// 7. Autokarten tauchen beim Scrollen auf, die Preise zaehlen dabei hoch
const karten = document.querySelectorAll(".karte");
karten.forEach(function (karte, i) {
    karte.classList.add("versteckt");
    karte.style.transitionDelay = (i % 5) * 0.12 + "s";
});
const beobachter = new IntersectionObserver(function (eintraege) {
    eintraege.forEach(function (eintrag) {
        if (eintrag.isIntersecting) {
            eintrag.target.classList.remove("versteckt");
            preisZaehlen(eintrag.target.querySelector(".preis"));
            beobachter.unobserve(eintrag.target);
        }
    });
}, { threshold: 0.15 });
karten.forEach(function (karte) { beobachter.observe(karte); });

// Preis wie "CHF 1'500'000" von 0 hochzaehlen
function preisZaehlen(element) {
    if (!element) return;
    const ziel = parseInt(element.textContent.replace(/\D/g, ""));
    const beginn = performance.now();
    function schritt(jetzt) {
        const anteil = Math.min((jetzt - beginn) / 1500, 1);
        const zahl = Math.round(ziel * anteil);
        element.textContent = "CHF " + zahl.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "'");
        if (anteil < 1) requestAnimationFrame(schritt);
    }
    requestAnimationFrame(schritt);
}

// 8. Grosse Ueberschrift tippt sich selbst (nicht auf der Auto-Seite)
const titel = document.querySelector("h1");
if (titel && !document.getElementById("auto-name")) {
    const text = titel.textContent;
    titel.textContent = "";
    let buchstabe = 0;
    const tippen = setInterval(function () {
        titel.textContent = text.slice(0, ++buchstabe);
        if (buchstabe >= text.length) clearInterval(tippen);
    }, 70);
}

// 9. Kontaktformular: Auto von der Detail-Seite schon eintragen
const wunschAuto = new URLSearchParams(location.search).get("auto");
const nachricht = document.getElementById("nachricht");
if (wunschAuto && nachricht) {
    document.getElementById("thema").value = "probefahrt";
    nachricht.value = "Hallo, ich möchte gerne eine Probefahrt mit dem " + wunschAuto + " machen.";
}
