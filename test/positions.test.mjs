// The position tool's helpers. Expected coordinates come from GeographicLib
// (GeoConvert 2.7, or the contract vectors it generated) or from the
// definition of the format, never from this code's own output.

import assert from "node:assert/strict";
import test from "node:test";
import * as core from "@omcoskun/convert-tools";
import {
  compactNumber,
  formatOutputs,
  handoffPoint,
  positionSnippet,
  readPoint,
  readPointWithOptions,
  readPosition,
  valuesFrom,
  resolutionLabel,
  sourceNote,
} from "../src/tools/positions/positions.js";
import { readJson, vector } from "./support/files.mjs";

const { text } = readJson("public/lang.json").tr;
const ANKARA = { ddLat: "39.933365", ddLon: "32.859742" };

// Roughly 1 µm on the ground.
const DEGREE_TOLERANCE = 1e-11;

function assertPoint(actual, latitude, longitude, label) {
  assert.ok(Math.abs(actual.latitude - latitude) <= DEGREE_TOLERANCE, `${label} latitude ${actual.latitude}`);
  assert.ok(Math.abs(actual.longitude - longitude) <= DEGREE_TOLERANCE, `${label} longitude ${actual.longitude}`);
}

test("compactNumber prints fixed-point text without trailing zeros", () => {
  assert.equal(compactNumber(1), "1");
  assert.equal(compactNumber(100000), "100000");
  assert.equal(compactNumber(0.0005), "0.0005");
  assert.equal(compactNumber(5e-11), "0.00000000005");
  assert.equal(compactNumber(-0.25), "-0.25");
  assert.equal(compactNumber(12.3456789, 3), "12.346");
  assert.equal(compactNumber(0.0001, 3), "0");
});

test("readPoint parses DD, DMS and DDM by their definitions", () => {
  assertPoint(readPoint("dd", ANKARA), 39.933365, 32.859742, "dd");
  assertPoint(
    readPoint("dms", { dmsLat: `39°56'00.114"N`, dmsLon: `032°51'35.071"E` }),
    39 + 56 / 60 + 0.114 / 3600,
    32 + 51 / 60 + 35.071 / 3600,
    "dms",
  );
  assertPoint(
    readPoint("ddm", { ddmLat: `39°56.0019'S`, ddmLon: `032°51.5845'W` }),
    -(39 + 56.0019 / 60),
    -(32 + 51.5845 / 60),
    "ddm",
  );
});

test("readPoint decodes MGRS and UTM like GeoConvert", () => {
  // echo 36SVK8801520370 | GeoConvert -g -p 9  (centre of the 1 m cell)
  const mgrs = readPoint("mgrs", { mgrs: "36S VK 88015 20370" });
  assertPoint(mgrs, 39.93336189696109, 32.85973629744993, "mgrs");
  assert.equal(mgrs.sourceKind, "cell");
  assert.equal(mgrs.sourceCellMetres, 1);
  // echo "36N 488015.988 4420370.844" | GeoConvert -g -p 9
  const utm = readPoint("utm", { zone: "36", hemisphere: "N", easting: "488015.988", northing: "4420370.844" });
  assertPoint(utm, 39.93336500326878, 32.85974200254195, "utm");
  assert.equal(utm.sourceKind, "point");
});

test("readPoint decodes GARS and GEOREF to the cell centres of the contract vectors", () => {
  const garsRow = vector("gars.csv", "ankara-p2");
  const gars = readPoint("gars", { gars: garsRow.expected_code });
  assertPoint(gars, Number(garsRow.expected_center_latitude), Number(garsRow.expected_center_longitude), "gars");
  assert.equal(gars.sourceCellDegrees, 5 / 60);
  const georefRow = vector("georef.csv", "ankara-p4");
  const georef = readPoint("georef", { georef: georefRow.expected_code });
  assertPoint(
    georef,
    Number(georefRow.expected_center_latitude),
    Number(georefRow.expected_center_longitude),
    "georef",
  );
  assert.ok(Math.abs(georef.sourceCellDegrees - 0.01 / 60) < 1e-18);
});

test("readPoint reads NMEA 0183 angles and ECEF Cartesian metres", () => {
  assertPoint(readPoint("nmea", { nmeaLat: "4807.038N", nmeaLon: "01131.000E" }), 48 + 7.038 / 60, 11 + 31 / 60, "nmea");
  // -0 is south/west (GeographicLib's rule), not a different zero.
  const south = readPoint("nmea", { nmeaLat: "0000.0000S", nmeaLon: "00000.0000W" });
  assert.ok(Object.is(south.latitude, -0), String(south.latitude));
  assert.ok(Object.is(south.longitude, -0), String(south.longitude));
  const ecef = core.geodeticToEcef(39.933365, 32.859742, 123.456);
  const read = readPoint("ecef", { ecefX: String(ecef.x), ecefY: String(ecef.y), ecefZ: String(ecef.z) });
  assertPoint(read, 39.933365, 32.859742, "ecef");
  // The ECEF input keeps the ellipsoidal height; it is not the map elevation.
  assert.ok(Math.abs(read.height - 123.456) < 1e-6, String(read.height));
  assert.equal(read.sourceKind, "point");
});

test("readPoint passes core errors through and rejects an unknown format", () => {
  assert.throws(() => readPoint("mgrs", { mgrs: "36S VK 88015 2037" }), { name: "ConvertToolsError" });
  assert.throws(() => readPoint("dd", { ddLat: "abc", ddLon: "1" }), { code: "INVALID_NUMBER" });
  assert.throws(() => readPoint("nmea", { nmeaLat: "3956.0019", nmeaLon: "03251.5845E" }), { code: "INVALID_ANGLE" });
  assert.throws(() => readPoint("ecef", { ecefX: "abc", ecefY: "0", ecefZ: "0" }), { code: "INVALID_NUMBER" });
  assert.throws(() => readPoint("w3w", {}), { message: "Unknown input format w3w." });
});

test("Ankara outputs match GeoConvert and the contract vectors", () => {
  const results = core.coordinateResults(readPoint("dd", ANKARA), 5);
  // echo "39.933365 32.859742" | GeoConvert -m -p 0
  assert.equal(results.mgrs.replace(/ /g, ""), "36SVK8801520370");
  assert.equal(results.mgrs, "36 S VK 88015 20370");
  // echo "39.933365 32.859742" | GeoConvert -u -p 9 -> 36n 488015.987782238 4420370.843637543
  assert.equal(results.utmUps, "36N  488015.988 E  4420370.844 N");
  // echo "39.933365 32.859742" | GeoConvert -d -p 4 -> 39d56'00.11400"N 032d51'35.07120"E
  assert.equal(results.dms, `39°56'00.11400"N  032°51'35.07120"E`);
  // 0.933365 * 60 = 56.0019 and 0.859742 * 60 = 51.58452 minutes.
  assert.equal(results.ddm, `39°56.0019000'N  032°51.5845200'E`);
  assert.equal(results.gars, vector("gars.csv", "ankara-p2").expected_code);
  assert.equal(results.georef, vector("georef.csv", "ankara-p4").expected_code);
});

test("resolutionLabel shows each output's step in its own unit", () => {
  assert.equal(resolutionLabel("mgrs", { kind: "grid-cell", cellMetres: 1 }, text), "1 m hücre");
  assert.equal(resolutionLabel("mgrs", { kind: "grid-cell", cellMetres: 100000 }, text), "100000 m hücre");
  assert.equal(resolutionLabel("gars", { kind: "angular-cell", cellDegrees: 5 / 60 }, text), "5′ hücre");
  assert.equal(resolutionLabel("georef", { kind: "angular-cell", cellDegrees: 0.01 / 60 }, text), "0.01′ hücre");
  assert.equal(
    resolutionLabel("utmUps", { kind: "grid-rounding", maximumErrorMetresPerAxis: 0.0005 }, text),
    "±0.0005 m çıktı yuvarlaması, eksen başına",
  );
  // Half of the last printed digit: 0.00001″ (DMS), 0.0000001′ (DDM), 1e-10° (DD).
  assert.equal(
    resolutionLabel("dms", { kind: "angular-rounding", maximumErrorDegrees: 0.000005 / 3600 }, text),
    "±0.000005″ çıktı yuvarlaması",
  );
  assert.equal(
    resolutionLabel("ddm", { kind: "angular-rounding", maximumErrorDegrees: 0.00000005 / 60 }, text),
    "±0.00000005′ çıktı yuvarlaması",
  );
  assert.equal(
    resolutionLabel("dd", { kind: "angular-rounding", maximumErrorDegrees: 5e-11 }, text),
    "±0.00000000005° çıktı yuvarlaması",
  );
  assert.equal(resolutionLabel("dd", undefined, text), "");
  assert.equal(resolutionLabel("dd", { kind: "something-else" }, text), "");
});

test("resolutionLabel reads the resolution metadata of coordinateResults", () => {
  const { resolution } = core.coordinateResults(readPoint("dd", ANKARA), 5);
  const labels = Object.fromEntries(
    Object.entries(resolution).map(([key, value]) => [key, resolutionLabel(key, value, text)]),
  );
  assert.deepEqual(labels, {
    dd: "±0.00000000005° çıktı yuvarlaması",
    dms: "±0.000005″ çıktı yuvarlaması",
    ddm: "±0.00000005′ çıktı yuvarlaması",
    mgrs: "1 m hücre",
    utmUps: "±0.0005 m çıktı yuvarlaması, eksen başına",
    gars: "5′ hücre",
    georef: "0.01′ hücre",
  });
});

test("sourceNote says whether outputs describe the point or the cell centre", () => {
  assert.equal(sourceNote({ sourceKind: "point" }, text), text.pointSource);
  assert.equal(sourceNote({ sourceKind: "cell", sourceCellMetres: 1 }, text), `${text.cellSource} 1 m`);
  assert.equal(sourceNote({ sourceKind: "area", sourceCellDegrees: 5 / 60 }, text), `${text.cellSource} 5′`);
  assert.equal(sourceNote({ sourceKind: "cell", sourceCellDegrees: 0.01 / 60 }, text), `${text.cellSource} 0.01′`);
});

test("formatOutputs applies the GEOREF precision and the DMS and DDM digits", () => {
  const ankara = readPoint("dd", ANKARA);
  const outputs = formatOutputs(ankara, { mgrsPrecision: 5, georefPrecision: 2, dmsDigits: 0, ddmDigits: 7 });
  assert.equal(outputs.georef, core.encodeGeoref(32.859742, 39.933365, 2));
  assert.equal(outputs.dms.split("  ")[0], core.formatDms(39.933365, "latitude", 0));
  assert.equal(outputs.dms.split("  ")[1], core.formatDms(32.859742, "longitude", 0));
  // The rest is coordinateResults at its own digits.
  const base = core.coordinateResults(ankara, 5);
  for (const key of ["dd", "ddm", "mgrs", "utmUps", "gars"]) assert.equal(outputs[key], base[key], key);
  // Resolution follows the digits: 1″ steps (±0.5″), 1′ GEOREF cells.
  assert.equal(resolutionLabel("dms", outputs.resolution.dms, text), "±0.5″ çıktı yuvarlaması");
  assert.equal(resolutionLabel("georef", outputs.resolution.georef, text), "1′ hücre");
  const coarse = formatOutputs(ankara, { mgrsPrecision: 2, georefPrecision: 0, dmsDigits: 5, ddmDigits: 1 });
  assert.equal(coarse.mgrs, core.coordinateResults(ankara, 2).mgrs);
  assert.equal(coarse.georef, core.encodeGeoref(32.859742, 39.933365, 0));
  assert.equal(resolutionLabel("georef", coarse.resolution.georef, text), "60′ hücre");
  assert.equal(coarse.ddm.split("  ")[0], core.formatDdm(39.933365, "latitude", 1));
  assert.equal(resolutionLabel("ddm", coarse.resolution.ddm, text), "±0.05′ çıktı yuvarlaması");
});

test("formatOutputs writes NMEA at nmeaDigits and ECEF at the ellipsoidal height", () => {
  const ankara = readPoint("dd", ANKARA);
  const outputs = formatOutputs(ankara, { nmeaDigits: 2, ecefHeight: 123.456 });
  assert.equal(outputs.nmea, "3956.00N  03251.58E");
  assert.equal(outputs.nmea, `${core.formatNmea(39.933365, "latitude", 2)}  ${core.formatNmea(32.859742, "longitude", 2)}`);
  const ecef = core.geodeticToEcef(39.933365, 32.859742, 123.456);
  assert.equal(outputs.ecef, `X ${ecef.x.toFixed(3)} m  Y ${ecef.y.toFixed(3)} m  Z ${ecef.z.toFixed(3)} m`);
  assert.equal(resolutionLabel("nmea", outputs.resolution.nmea, text), "±0.005′ çıktı yuvarlaması");
  assert.equal(resolutionLabel("ecef", outputs.resolution.ecef, text), "±0.0005 m çıktı yuvarlaması, eksen başına");
  // The default is four minute digits and height 0.
  const defaults = formatOutputs(ankara);
  assert.equal(defaults.nmea, "3956.0019N  03251.5845E");
  const zero = core.geodeticToEcef(39.933365, 32.859742, 0);
  assert.equal(defaults.ecef, `X ${zero.x.toFixed(3)} m  Y ${zero.y.toFixed(3)} m  Z ${zero.z.toFixed(3)} m`);
  // -0 is south/west in the NMEA text; it is not turned into +0.
  assert.equal(formatOutputs({ latitude: -0, longitude: -0 }).nmea, "0000.0000S  00000.0000W");
});

test("an invalid height affects only the ECEF output and records its code", () => {
  const ankara = readPoint("dd", ANKARA);
  const base = formatOutputs(ankara);
  for (const height of ["-", "1e", "abc", "--5"]) {
    const outputs = formatOutputs(ankara, { ecefHeight: height });
    assert.equal(outputs.ecef, null, height);
    assert.equal(outputs.errors.ecef, "INVALID_NUMBER", height);
    assert.equal(outputs.resolution.ecef.maximumErrorMetresPerAxis, 0.0005, height);
    for (const key of ["dd", "dms", "ddm", "nmea", "mgrs", "utmUps", "gars", "georef"]) {
      assert.equal(outputs[key], base[key], `${height} ${key}`);
    }
    // Switching to ECEF with the invalid height in place keeps the old fields.
    assert.deepEqual(valuesFrom("ecef", outputs, { ecefX: "1" }, { latitude: "", longitude: "" }), { ecefX: "1" });
  }
  // An empty height is 0; a decimal comma and a negative height are numbers.
  assert.equal(formatOutputs(ankara, { ecefHeight: "" }).ecef, base.ecef);
  assert.equal(formatOutputs(ankara, { ecefHeight: "" }).errors.ecef, undefined);
  const comma = formatOutputs(ankara, { ecefHeight: "12,5" });
  assert.equal(comma.ecef, formatOutputs(ankara, { ecefHeight: 12.5 }).ecef);
  assert.equal(comma.errors.ecef, undefined);
  const negative = formatOutputs(ankara, { ecefHeight: "-5" });
  assert.equal(negative.ecef, formatOutputs(ankara, { ecefHeight: -5 }).ecef);
  assert.equal(negative.errors.ecef, undefined);
});

test("ECEF reads its height back and writes the same point with it", () => {
  const latitude = 39.933365;
  const longitude = 32.859742;
  const height = 123.456;
  const ecef = core.geodeticToEcef(latitude, longitude, height);
  const back = core.ecefToGeodetic(ecef.x, ecef.y, ecef.z);
  assertPoint(back, latitude, longitude, "ecef round trip");
  assert.ok(Math.abs(back.height - height) < 1e-6, String(back.height));
  const source = readPoint("ecef", { ecefX: String(ecef.x), ecefY: String(ecef.y), ecefZ: String(ecef.z) });
  const outputs = formatOutputs(source, { ecefHeight: source.height });
  const values = valuesFrom("ecef", outputs, {}, { latitude: "", longitude: "" });
  assert.deepEqual(values, {
    ecefX: ecef.x.toFixed(3),
    ecefY: ecef.y.toFixed(3),
    ecefZ: ecef.z.toFixed(3),
  });
  // Without an explicit height the source's decoded height describes the same point.
  assert.equal(formatOutputs(source).ecef, outputs.ecef);
});
test("readPointWithOptions reads an MGRS square at its centre or its south-west corner", () => {
  // decodeMgrs("36SVK8820", false) and (…, true): the 1 km square's corner and centre.
  const corner = readPointWithOptions("mgrs", { mgrs: "36SVK8820" }, { mgrsCorner: true });
  assert.equal(corner.latitude, 39.93002351597026);
  assert.equal(corner.sourceCellMetres, 1000);
  assert.equal(corner.sourceCorner, true);
  const centre = readPointWithOptions("mgrs", { mgrs: "36SVK8820" }, { mgrsCorner: false });
  assert.equal(centre.latitude, 39.934535397531235);
  assert.equal(sourceNote(corner, text), `${text.cornerSource} 1000 m`);
  // Other formats ignore the option.
  assertPoint(readPointWithOptions("dd", ANKARA, { mgrsCorner: true }), 39.933365, 32.859742, "dd");
});

test("readPosition says what a half-typed, empty or invalid input means and never throws", () => {
  assert.equal(readPosition("dd", { dd: "" }).status, "empty");
  assert.equal(readPosition("dd", { dd: "39.9" }).status, "incomplete");
  assert.equal(readPosition("dd", { dd: "91, 10" }).status, "invalid");
  const valid = readPosition("dd", { dd: "39.933365, 32.859742" });
  assert.equal(valid.status, "valid");
  assertPoint(valid.source, 39.933365, 32.859742, "dd text");
  assert.equal(readPosition("mgrs", { mgrs: "  " }).status, "empty");
  assert.deepEqual(readPosition("mgrs", { mgrs: "36S VK 88015 2037" }), { status: "error", code: "INVALID_MGRS" });
  assert.equal(readPosition("utm", { zone: "36", hemisphere: "N", easting: "", northing: "" }).status, "empty");
  assert.equal(readPosition("nmea", { nmeaLat: "", nmeaLon: "" }).status, "empty");
  assert.deepEqual(readPosition("nmea", { nmeaLat: "4807.038N", nmeaLon: "01131.000N" }), {
    status: "error",
    code: "INVALID_ANGLE",
  });
  assert.equal(readPosition("ecef", { ecefX: "", ecefY: "", ecefZ: "" }).status, "empty");
  assert.deepEqual(readPosition("ecef", { ecefX: "abc", ecefY: "0", ecefZ: "0" }), {
    status: "error",
    code: "INVALID_NUMBER",
  });
});

test("positionSnippet writes the core calls that produced the outputs, and they run", () => {
  const options = { mgrsPrecision: 5, georefPrecision: 4, dmsDigits: 5, ddmDigits: 7, mgrsCorner: false };
  const dd = positionSnippet("dd", { dd: "39.933365, 32.859742" }, options);
  assert.equal(dd, 'const point = fromDecimalDegrees("39.933365", "32.859742");\ncoordinateResults(point, 5);');
  const corner = positionSnippet("mgrs", { mgrs: "36SVK8820" }, { ...options, mgrsCorner: true, georefPrecision: 2, dmsDigits: 0 });
  assert.match(corner, /^const point = decodeMgrs\("36SVK8820", false\);/);
  assert.ok(corner.includes("encodeGeoref(point.longitude, point.latitude, 2);"), corner);
  assert.ok(corner.includes('formatDms(point.latitude, "latitude", 0);'), corner);
  for (const snippet of [dd, corner]) {
    assert.doesNotThrow(() => new Function(...Object.keys(core), snippet)(...Object.values(core)), snippet);
  }
});

test("positionSnippet writes the NMEA and ECEF readers and their option calls", () => {
  const nmea = positionSnippet("nmea", { nmeaLat: "3956.0019N", nmeaLon: "03251.5845E" }, { nmeaDigits: 2 });
  assert.equal(
    nmea,
    [
      'const point = fromNmea("3956.0019N", "03251.5845E");',
      "coordinateResults(point, 5);",
      'formatNmea(point.latitude, "latitude", 2);',
      'formatNmea(point.longitude, "longitude", 2);',
    ].join("\n"),
  );
  const ecef = positionSnippet(
    "ecef",
    { ecefX: "4113952.444", ecefY: "2657336.681", ecefZ: "4072394.283" },
    { ecefHeight: 123.456 },
  );
  assert.match(ecef, /^const point = ecefToGeodetic\("4113952\.444", "2657336\.681", "4072394\.283"\);/);
  assert.ok(ecef.includes('geodeticToEcef(point.latitude, point.longitude, "123.456");'), ecef);
  const noHeight = positionSnippet("ecef", { ecefX: "1", ecefY: "2", ecefZ: "3" });
  assert.ok(!noHeight.includes("geodeticToEcef"), noHeight);
  for (const height of ["-", "1e", "abc", "--5"]) {
    const invalid = positionSnippet("dd", { dd: "39.933365, 32.859742" }, { ecefHeight: height });
    assert.ok(!invalid.includes("geodeticToEcef"), `${height}: ${invalid}`);
  }
  const comma = positionSnippet("dd", { dd: "39.933365, 32.859742" }, { ecefHeight: "12,5" });
  assert.ok(comma.includes('geodeticToEcef(point.latitude, point.longitude, "12.5");'), comma);
  for (const snippet of [nmea, ecef, noHeight, comma]) {
    assert.doesNotThrow(() => new Function(...Object.keys(core), snippet)(...Object.values(core)), snippet);
  }
});

test("handoffPoint passes typed DD text through and full degrees otherwise", () => {
  assert.deepEqual(handoffPoint("dd", { dd: "39.933365, 32.859742" }, readPoint("dd", ANKARA)), {
    latitude: "39.933365",
    longitude: "32.859742",
  });
  const mgrs = readPoint("mgrs", { mgrs: "36S VK 88015 20370" });
  assert.deepEqual(handoffPoint("mgrs", {}, mgrs), { latitude: String(mgrs.latitude), longitude: String(mgrs.longitude) });
});

test("valuesFrom fills the fields of the format switched to from the current position", () => {
  const ankara = readPoint("dd", ANKARA);
  const outputs = formatOutputs(ankara);
  const point = { latitude: "39.933365", longitude: "32.859742" };
  for (const format of ["dd", "dms", "ddm", "nmea", "mgrs", "utm", "ecef", "gars", "georef"]) {
    const read = readPosition(format, valuesFrom(format, outputs, {}, point));
    assert.equal(read.status, "valid", format);
    // Within the format's own cell: GARS is 5′, the others are much finer.
    const tolerance = format === "gars" ? 0.05 : 1e-4;
    assert.ok(Math.abs(read.source.latitude - 39.933365) < tolerance, `${format} ${read.source.latitude}`);
  }
  const nmea = valuesFrom("nmea", outputs, {}, point);
  assert.deepEqual([nmea.nmeaLat, nmea.nmeaLon], outputs.nmea.split(/\s{2,}/));
  const ecef = valuesFrom("ecef", outputs, {}, point);
  assert.equal(`X ${ecef.ecefX} m  Y ${ecef.ecefY} m  Z ${ecef.ecefZ} m`, outputs.ecef);
  const ups = valuesFrom("utm", formatOutputs({ latitude: 85, longitude: 0 }), {}, point);
  assert.deepEqual([ups.zone, ups.hemisphere, ups.easting], ["0", "N", "2000000.000"]);
});
