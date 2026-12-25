// Draws the spill, plants and protected areas that server.js reads from Oracle.
const $ = (id) => document.getElementById(id);

async function getJson(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

// Oracle gives GeoJSON; ArcGIS wants its own format.
// GeoJSON outer edges run counterclockwise and ArcGIS ones clockwise, so reverse them.
function toArcGIS(shape) {
  const spatialReference = { wkid: 4326 };
  const reversed = (rings) => rings.map((ring) => [...ring].reverse());
  if (shape.type === "MultiPolygon") {
    return { type: "polygon", rings: shape.coordinates.flatMap(reversed), spatialReference };
  }
  if (shape.type === "Point") {
    const [longitude, latitude] = shape.coordinates;
    return { type: "point", longitude, latitude, spatialReference };
  }
  return { type: "polygon", rings: reversed(shape.coordinates), spatialReference };
}

const fill = (color, outline, style = "solid", width = 2) =>
  ({ type: "simple-fill", color, outline: { type: "simple-line", color: outline, width, style } });
const SYMBOLS = {
  plant: { type: "simple-marker", style: "square", size: 13, color: "#0d6275", outline: { color: "white", width: 2 } },
  zone: fill([22, 130, 95, 0.3], "#0f6b4d"),
  oil: fill([35, 24, 20, 0.6], "#231814"),
  slick: fill([176, 58, 0, 0.75], "#8a2d00"),
  slickFaint: fill([176, 58, 0, 0.2], [138, 45, 0, 0.55], "solid", 1.5),
  ring: { type: "simple-marker", style: "circle", size: 38, color: [0, 0, 0, 0], outline: { color: "#8a2d00", width: 2 } },
  drift: fill([20, 80, 190, 0.55], "#12408f"),
  seen: fill([0, 0, 0, 0], "#8a2d00", "dash", 2),
  track: { type: "simple-line", color: "#12408f", width: 2, style: "short-dot" },
  previous: fill([0, 0, 0, 0], "#ffffff", "dash", 2),
};
const label = (text, yoffset) => ({
  type: "text", text, yoffset, color: "#14282f", haloColor: "white", haloSize: 2,
  font: { size: 11, weight: "bold", family: "Arial" },
});

const PANELS = { spill: "spill-panel", slicks: "slick-panel", drift: "drift-panel" };

// Small helper to create an element with a class and text
const el = (tag, className, text = "") => Object.assign(document.createElement(tag), { className, textContent: text });

function showRisks(risks) {
  $("risks").replaceChildren(...risks.map((r) => {
    const item = el("li", "");
    const row = el("div", "row");
    row.append(el("span", "site", r.site), el("span", `risk ${r.risk}`, `${r.risk} ${r.score}`));
    const bar = el("div", `bar ${r.risk}`);
    const level = el("span", "");
    level.style.width = `${r.score}%`;
    bar.append(level);
    const reached = r.oiledPct ? `Oil has reached it, ${r.oiledPct}% oiled` : "Oil has reached it";
    const distance = r.km === 0 ? reached : `${r.km} km from the oil`;
    item.append(row, bar, el("div", "muted", distance + (r.alertSaved ? " · alert saved" : "")));
    return item;
  }));
}

async function start() {
  const [sites, snapshots, slicks] = await Promise.all([
    getJson("/api/sites"), getJson("/api/spills/1"), getJson("/api/slicks"),
  ]);
  if (!snapshots.length) throw new Error("Spill 1 has no snapshots yet.");

  const [EsriMap, MapView, GraphicsLayer, Graphic] = await $arcgis.import([
    "@arcgis/core/Map.js", "@arcgis/core/views/MapView.js",
    "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js",
  ]);
  const siteLayer = new GraphicsLayer();
  const oilLayer = new GraphicsLayer();
  const slickLayer = new GraphicsLayer({ visible: false });
  const ringLayer = new GraphicsLayer({ visible: false });
  const driftLayer = new GraphicsLayer({ visible: false });
  const labelLayer = new GraphicsLayer();
  const view = new MapView({
    container: "map",
    map: new EsriMap({ basemap: "osm", layers: [siteLayer, oilLayer, slickLayer, ringLayer, driftLayer, labelLayer] }),
    center: [48.41, 28.765],
    zoom: 12,
  });

  for (const site of sites) {
    const geometry = toArcGIS(site.shape);
    const isPoint = geometry.type === "point";
    const graphic = new Graphic({
      geometry, symbol: isPoint ? SYMBOLS.plant : SYMBOLS.zone,
      attributes: { name: site.name, type: site.type, importance: site.importance },
      popupTemplate: { title: "{name}", content: "{type}, importance {importance} of 5" },
    });
    // Points and their labels show in both views; the simulated zone only with the simulated spill
    (isPoint ? labelLayer : siteLayer).add(graphic);
    (isPoint ? labelLayer : siteLayer).add(new Graphic({
      geometry: isPoint ? geometry : graphic.geometry.extent.center,
      symbol: label(site.name, isPoint ? -20 : 0),
    }));
  }

  function showSnapshot(index) {
    const now = snapshots[index];
    const before = snapshots[index - 1];
    oilLayer.removeAll();
    oilLayer.add(new Graphic({ geometry: toArcGIS(now.shape), symbol: SYMBOLS.oil }));
    if (before) oilLayer.add(new Graphic({ geometry: toArcGIS(before.shape), symbol: SYMBOLS.previous }));
    $("time").textContent = now.time;
    $("area").textContent = now.areaKm2;
    $("growth").textContent = before
      ? `${(now.areaKm2 - before.areaKm2).toFixed(1)} km² more than at ${before.time.slice(11)} (dashed line)`
      : "First observation";
    showRisks(now.risks);
  }

  // Satellite detections: least certain first, so the most certain are drawn on top
  const slickGraphics = new Map(slicks.toReversed().map((s) => [s.id, new Graphic({
    geometry: toArcGIS(s.shape),
    symbol: s.confidence >= 50 ? SYMBOLS.slick : SYMBOLS.slickFaint,
    attributes: s,
    popupTemplate: {
      title: "Possible slick, {time} UTC",
      content: "{areaKm2} km². Slick confidence {confidence}%, machine confidence {machineConfidence}%. Nearest plant: {nearest}, {km} km. <a href='{url}' target='_blank' rel='noopener'>Open in Cerulean</a>",
    },
  })]));
  slickLayer.addMany([...slickGraphics.values()]);
  // Slicks found at the same moment belong to one satellite pass
  const passes = [...new Set(slicks.map((s) => s.time))].sort();

  // Position 0 shows every detection; positions 1, 2, 3... show one pass each
  function showPass(index) {
    const pass = passes[index - 1];
    const shown = pass ? slicks.filter((s) => s.time === pass) : slicks;
    view.closePopup();
    for (const [id, graphic] of slickGraphics) graphic.visible = shown.some((s) => s.id === id);
    // Small slicks are easy to miss, so circle them while a single pass is showing
    ringLayer.removeAll();
    if (pass) {
      ringLayer.addMany(shown.map((s) => new Graphic({
        geometry: slickGraphics.get(s.id).geometry.extent.center, symbol: SYMBOLS.ring,
      })));
    }
    $("slick-count").textContent = shown.length;
    $("slick-word").textContent = shown.length === 1 ? "detection" : "detections";
    if (!slicks.length) $("slick-period").textContent = "None saved yet. Run: npm --prefix app run import";
    else if (pass) $("slick-period").textContent = `Pass ${index} of ${passes.length}: ${pass} UTC`;
    else $("slick-period").textContent = `All passes, ${passes[0].slice(0, 10)} to ${passes.at(-1).slice(0, 10)}`;
    listSlicks(shown);
  }

  function listSlicks(shown) {
    $("slicks").replaceChildren(...shown.map((s) => {
      const item = el("li", "");
      const button = el("button", "");
      button.type = "button";
      const row = el("div", "row");
      row.append(el("span", "site", `${s.areaKm2} km²`), el("span", "risk", `${s.confidence}%`));
      button.append(row, el("div", "muted", `${s.time} · ${s.km} km from ${s.nearest}`));
      button.addEventListener("click", () => openDrift(s));
      item.append(button);
      return item;
    }));
  }

  // Loads one slick's estimated positions and plays them on the shared timeline
  let latestRequest = 0;
  async function openDrift(slick) {
    stop();
    const request = ++latestRequest;
    let positions;
    try {
      positions = await getJson(`/api/slicks/${slick.id}/drift`);
    } catch (error) {
      if (request === latestRequest) $("slick-period").textContent = `Could not load the drift: ${error.message}`;
      return;
    }
    if (request !== latestRequest) return; // another button was pressed while this was loading
    if (positions.length < 2) {
      $("slick-period").textContent = "No drift saved for this slick. Run: npm --prefix app run drift";
      return;
    }

    const shapes = positions.map((p) => new Graphic({ geometry: toArcGIS(p.shape), symbol: SYMBOLS.drift }));
    const centers = shapes.map((g) => g.geometry.extent.center);
    const closest = positions.reduce((best, p) => (p.km < best.km ? p : best));
    $("drift-slick").textContent = `Seen ${slick.time} UTC. ${slick.areaKm2} km², slick confidence ${slick.confidence}%.`;
    $("drift-closest").textContent = `Closest in 24 hours: ${closest.km} km from ${closest.nearest}, `
      + (closest.hours ? `after ${closest.hours} hours` : "when it was seen");

    function drawDrift(index) {
      const p = positions[index];
      driftLayer.removeAll();
      if (index > 0) {
        driftLayer.add(new Graphic({
          symbol: SYMBOLS.track,
          geometry: {
            type: "polyline", spatialReference: { wkid: 4326 },
            paths: [centers.slice(0, index + 1).map((c) => [c.longitude ?? c.x, c.latitude ?? c.y])],
          },
        }));
        driftLayer.add(shapes[index]);
      }
      driftLayer.add(new Graphic({ geometry: shapes[0].geometry, symbol: SYMBOLS.seen }));
      $("drift-time").textContent = p.hours ? `Estimate, ${p.hours} hours later` : "Where the satellite saw it";
      $("drift-moved").textContent = p.movedKm;
      $("drift-nearest").textContent = `${p.km} km from ${p.nearest}`;
    }
    setView("drift", {
      timeline: { ticks: positions.map((p) => (p.hours ? `+${p.hours} h` : "Seen")), draw: drawDrift },
      target: shapes.slice(1).reduce((all, g) => all.union(g.geometry.extent), shapes[0].geometry.extent.clone()).expand(1.25),
    });
  }

  function setView(name, { timeline: next, target }) {
    stop();
    view.closePopup();
    oilLayer.visible = siteLayer.visible = name === "spill";
    slickLayer.visible = ringLayer.visible = name === "slicks";
    driftLayer.visible = name === "drift";
    for (const panel of ["spill", "slicks", "drift"]) $(PANELS[panel]).hidden = panel !== name;
    $("view-spill").setAttribute("aria-pressed", name === "spill");
    $("view-slicks").setAttribute("aria-pressed", name !== "spill");
    useTimeline(next);
    view.goTo(target).catch(() => {});
  }

  const showSpill = () => {
    latestRequest++;
    setView("spill", { timeline: spillTimeline, target: { center: [48.41, 28.765], zoom: 12 } });
  };
  const showSlicks = () => {
    latestRequest++;
    setView("slicks", { timeline: slickTimeline, target: slicks.length ? [...slickGraphics.values()] : { zoom: 9 } });
  };
  $("view-spill").addEventListener("click", showSpill);
  $("view-slicks").addEventListener("click", showSlicks);
  $("drift-back").addEventListener("click", showSlicks);

  // Both views share one slider and Play button. Each timeline has labels and a function that draws a position.
  const shortDate = (time) => new Date(`${time.slice(0, 10)}T00:00Z`)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const spillTimeline = { ticks: snapshots.map((s) => s.time.slice(11)), draw: showSnapshot };
  const slickTimeline = { ticks: ["All", ...passes.map(shortDate)], draw: showPass };
  let timeline = spillTimeline;
  let timer = null;

  function goToPosition(index) {
    $("slider").value = index;
    $("slider").setAttribute("aria-valuetext", timeline.ticks[index]);
    timeline.draw(index);
  }

  function useTimeline(next) {
    timeline = next;
    $("slider").max = next.ticks.length - 1;
    $("ticks").replaceChildren(...next.ticks.map((text) => el("span", "", text)));
    goToPosition(0);
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    $("play").textContent = "Play";
  }

  $("slider").addEventListener("input", () => { stop(); goToPosition(Number($("slider").value)); });
  $("play").addEventListener("click", () => {
    if (timer) return stop();
    const last = timeline.ticks.length - 1;
    let index = Number($("slider").value);
    if (index === last) index = -1;
    const step = () => {
      goToPosition(++index);
      if (index >= last) stop();
    };
    $("play").textContent = "Pause";
    timer = setInterval(step, 1800);
    step();
  });

  useTimeline(spillTimeline);
  await view.when();
}

start().catch((error) => {
  console.error(error);
  $("time").textContent = `Could not load: ${error.message}`;
});
