// ============== CONFIG ==============
const NEARBY_SOURCE = "overpass"; // "overpass" or "google"
const NEARBY_RADIUS_METERS = 1000;
const NEARBY_TYPES = ["restaurant", "cafe", "hospital", "park"];
const GOOGLE_PLACES_API_KEY = "YOUR_GOOGLE_KEY"; // if you switch to Google

// ============== UTILITIES ==============
const notify = (msg, type = "info") => {
  const container = document.getElementById("notifications");
  const el = document.createElement("div");
  el.className = `notification ${type}`;
  el.innerText = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
};

// ============== THEME ==============
const themeToggleBtn = document.getElementById("themeToggle");
let isDarkMode = localStorage.getItem("theme") === "dark";
document.documentElement.classList.toggle("dark-mode", isDarkMode);
themeToggleBtn.textContent = isDarkMode ? "☀️" : "🌙";
themeToggleBtn.onclick = () => {
  isDarkMode = !isDarkMode;
  document.documentElement.classList.toggle("dark-mode", isDarkMode);
  localStorage.setItem("theme", isDarkMode ? "dark" : "light");
  themeToggleBtn.textContent = isDarkMode ? "☀️" : "🌙";
};

// ============== MAP ==============
const map = L.map("map").setView([40.7128, -74.006], 13);
const layers = {
  OpenStreetMap: L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 19 }
  ),
  "CARTO Voyager": L.tileLayer(
    "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    { maxZoom: 20 }
  ),
};
L.control.layers(layers).addTo(map);
layers["OpenStreetMap"].addTo(map);

// ============== STATE ==============
let routingControl,
  currentLatLng,
  userMarker,
  poiLayerGroup = L.layerGroup().addTo(map);
const speedEl = document.getElementById("speed");
const speedLimitEl = document.getElementById("speedLimit");
const speedAlertEl = document.getElementById("speedAlert");

// ============== SPEED ZONES ==============
const speedZones = [
  {
    polygon: L.polygon([
      [40.715, -74.01],
      [40.715, -74.0],
      [40.705, -74.0],
      [40.705, -74.01],
    ]),
    speedLimit: 30,
  },
  {
    polygon: L.polygon([
      [40.72, -74.015],
      [40.72, -74.005],
      [40.71, -74.005],
      [40.71, -74.015],
    ]),
    speedLimit: 50,
  },
];
speedZones.forEach((z) =>
  z.polygon.addTo(map).bindPopup(`Speed Limit: ${z.speedLimit} km/h`)
);
const speedTraps = [
  L.marker([40.712, -74.008]).addTo(map).bindPopup("Speed Camera"),
  L.marker([40.718, -74.012]).addTo(map).bindPopup("User-Reported Trap"),
];
function getSpeedLimit(latlng) {
  return (
    speedZones.find((z) => z.polygon.getBounds().contains(latlng))
      ?.speedLimit ?? null
  );
}
function updateSpeed(speedKmh, latlng) {
  speedEl.textContent = `${speedKmh} km/h`;
  const limit = getSpeedLimit(latlng);
  if (limit) {
    speedLimitEl.textContent = `${limit} km/h`;
    if (speedKmh > limit) {
      speedAlertEl.textContent = "⚠️ Over Speed!";
      if (speedTraps.find((t) => map.distance(latlng, t.getLatLng()) < 500))
        notify("⚠️ Speed Camera Ahead!", "error");
    } else speedAlertEl.textContent = "";
  } else {
    speedLimitEl.textContent = "--";
    speedAlertEl.textContent = "";
  }
}

// ============== GEOLOCATION ==============
if (navigator.geolocation) {
  navigator.geolocation.watchPosition(
    (pos) => {
      currentLatLng = L.latLng(pos.coords.latitude, pos.coords.longitude);
      const speedKmh = pos.coords.speed
        ? (pos.coords.speed * 3.6).toFixed(1)
        : 0;
      updateSpeed(speedKmh, currentLatLng);

      if (userMarker) userMarker.setLatLng(currentLatLng);
      else
        userMarker = L.marker(currentLatLng)
          .addTo(map)
          .bindPopup("You are here");

      saveLocationHistory(currentLatLng);
      updateNearbyPlaces(currentLatLng);
    },
    (err) => notify("Geolocation error: " + err.message, "error"),
    { enableHighAccuracy: true }
  );
} else notify("Geolocation not supported", "error");

// ============== SEARCH ==============
async function geocodeQuery(query) {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
        query
      )}&limit=1`
    );
    const data = await res.json();
    return data[0] ?? null;
  } catch {
    return null;
  }
}
async function searchLocation() {
  const q = document.getElementById("searchInput").value.trim();
  if (!q) return notify("Enter a location", "info");
  notify("Searching...", "info");
  const result = await geocodeQuery(q);
  if (!result) return notify("Location not found", "error");
  const latlng = [parseFloat(result.lat), parseFloat(result.lon)];
  map.setView(latlng, 15);
  L.marker(latlng)
    .addTo(map)
    .bindPopup(`<strong>${result.display_name}</strong>`)
    .openPopup();
  updateNearbyPlaces(L.latLng(...latlng));
  notify("Location found!", "success");
}

// ============== ROUTING ==============
async function getRoute() {
  const startQ = document.getElementById("start").value.trim();
  const endQ = document.getElementById("end").value.trim();
  if (!startQ || !endQ) return notify("Enter start and destination", "error");

  const startData = startQ.includes(",")
    ? { lat: startQ.split(",")[0], lon: startQ.split(",")[1] }
    : await geocodeQuery(startQ);
  const endData = endQ.includes(",")
    ? { lat: endQ.split(",")[0], lon: endQ.split(",")[1] }
    : await geocodeQuery(endQ);
  if (!startData || !endData)
    return notify("Invalid start or destination", "error");

  const startLatLng = [parseFloat(startData.lat), parseFloat(startData.lon)];
  const endLatLng = [parseFloat(endData.lat), parseFloat(endData.lon)];

  if (routingControl) map.removeControl(routingControl);
  routingControl = L.Routing.control({
    waypoints: [L.latLng(startLatLng), L.latLng(endLatLng)],
    routeWhileDragging: true,
  }).addTo(map);
  routingControl.on("routesfound", (e) => {
    const r = e.routes[0];
    document.getElementById(
      "routeInfo"
    ).innerHTML = `<strong>Route</strong><br>Distance: ${(
      r.summary.totalDistance / 1000
    ).toFixed(2)} km<br>Time: ${Math.round(r.summary.totalTime / 60)} min`;
    document.getElementById("routeInfo").style.display = "block";
  });
}

// ============== HISTORY ==============
function saveLocationHistory(latlng) {
  if (
    !latlng ||
    typeof latlng.lat !== "number" ||
    typeof latlng.lng !== "number"
  ) {
    console.warn("Invalid latlng passed to saveLocationHistory:", latlng);
    return; // prevent crash
  }

  let history = JSON.parse(localStorage.getItem("locationHistory") || "[]");

  history.push({
    lat: latlng.lat,
    lon: latlng.lng,
    timestamp: Date.now(),
  });

  localStorage.setItem("locationHistory", JSON.stringify(history));
}

function autoDeleteHistory(months) {
  let history = JSON.parse(localStorage.getItem("locationHistory") || "[]");
  const cutoff = Date.now() - months * 30 * 24 * 60 * 60 * 1000;

  history = history.filter((entry) => entry.timestamp > cutoff);

  localStorage.setItem("locationHistory", JSON.stringify(history));
}

// initialize cleanup with default retention
autoDeleteHistory(3);

// bind dropdown
document.getElementById("retentionPeriod").onchange = (e) => {
  autoDeleteHistory(Number(e.target.value));
};
