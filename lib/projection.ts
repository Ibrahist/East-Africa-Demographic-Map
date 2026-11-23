export interface GeoBounds {
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
}

export function computeGeoBounds(geojson: any): GeoBounds {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  if (!geojson || !geojson.features) {
    return { minLng: 28.5, maxLng: 42.0, minLat: -11.8, maxLat: 5.5 };
  }

  const checkCoord = (lng: number, lat: number) => {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  };

  const processGeom = (geom: any) => {
    if (!geom) return;
    const type = geom.type;
    const coords = geom.coordinates;
    if (type === "Point") {
      checkCoord(coords[0], coords[1]);
    } else if (type === "Polygon") {
      for (const ring of coords) {
        for (const pt of ring) {
          checkCoord(pt[0], pt[1]);
        }
      }
    } else if (type === "MultiPolygon") {
      for (const poly of coords) {
        for (const ring of poly) {
          for (const pt of ring) {
            checkCoord(pt[0], pt[1]);
          }
        }
      }
    }
  };

  for (const f of geojson.features) {
    processGeom(f.geometry);
  }

  if (minLng === Infinity) {
    return { minLng: 28.5, maxLng: 42.0, minLat: -11.8, maxLat: 5.5 };
  }

  // Add 4% padding
  const padLng = (maxLng - minLng) * 0.04;
  const padLat = (maxLat - minLat) * 0.04;

  return {
    minLng: minLng - padLng,
    maxLng: maxLng + padLng,
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
  };
}

export function getProjector(
  bounds: GeoBounds,
  width: number,
  height: number
): (lng: number, lat: number) => [number, number] {
  const lngSpan = bounds.maxLng - bounds.minLng || 1;
  const latSpan = bounds.maxLat - bounds.minLat || 1;

  const midLat = ((bounds.minLat + bounds.maxLat) / 2) * (Math.PI / 180);
  const cosLat = Math.cos(midLat);
  const geoW = lngSpan * cosLat;
  const geoH = latSpan;

  // Fit into width * 0.94, height * 0.94 preserving true aspect ratio
  const scale = Math.min((width * 0.94) / geoW, (height * 0.94) / geoH);
  const offsetX = (width - geoW * scale) / 2;
  const offsetY = (height - geoH * scale) / 2;

  return (lng: number, lat: number): [number, number] => {
    const x = offsetX + (lng - bounds.minLng) * cosLat * scale;
    const y = height - (offsetY + (lat - bounds.minLat) * scale);
    return [x, y];
  };
}

export function geoToSvgPath(
  geometry: any,
  bounds: GeoBounds,
  width: number,
  height: number
): string {
  if (!geometry) return "";

  const project = getProjector(bounds, width, height);

  const ringToPath = (ring: number[][]): string => {
    if (!ring || ring.length === 0) return "";
    let str = "";
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = project(ring[i][0], ring[i][1]);
      if (i === 0) {
        str += `M ${x.toFixed(1)} ${y.toFixed(1)}`;
      } else {
        str += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
      }
    }
    str += " Z";
    return str;
  };

  if (geometry.type === "Polygon") {
    return geometry.coordinates.map((ring: number[][]) => ringToPath(ring)).join(" ");
  }

  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates
      .map((poly: number[][][]) =>
        poly.map((ring: number[][]) => ringToPath(ring)).join(" ")
      )
      .join(" ");
  }

  return "";
}

export function pointToSvg(
  coords: [number, number],
  bounds: GeoBounds,
  width: number,
  height: number
): [number, number] {
  const project = getProjector(bounds, width, height);
  return project(coords[0], coords[1]);
}

/**
 * Computes an authentic [lng, lat] centroid for Point, Polygon, and MultiPolygon geometries.
 * For MultiPolygons, selects the largest polygon part by area to prevent labels on small offshore islands.
 */
export function computeGeometryCentroid(geometry: any): [number, number] | null {
  if (!geometry) return null;
  const { type, coordinates } = geometry;

  if (type === "Point") {
    if (!coordinates || coordinates.length < 2) return null;
    return [coordinates[0], coordinates[1]];
  }

  const getRingCentroidAndArea = (ring: number[][]): { cx: number; cy: number; area: number } => {
    let area = 0;
    let cx = 0;
    let cy = 0;
    const n = ring.length;
    if (n < 3) {
      if (n === 0) return { cx: 0, cy: 0, area: 0 };
      const avgX = ring.reduce((sum, p) => sum + p[0], 0) / n;
      const avgY = ring.reduce((sum, p) => sum + p[1], 0) / n;
      return { cx: avgX, cy: avgY, area: 0 };
    }

    for (let i = 0; i < n - 1; i++) {
      const x0 = ring[i][0];
      const y0 = ring[i][1];
      const x1 = ring[i + 1][0];
      const y1 = ring[i + 1][1];
      const cross = x0 * y1 - x1 * y0;
      area += cross;
      cx += (x0 + x1) * cross;
      cy += (y0 + y1) * cross;
    }

    area = area / 2;
    if (Math.abs(area) < 1e-9) {
      const avgX = ring.reduce((sum, p) => sum + p[0], 0) / n;
      const avgY = ring.reduce((sum, p) => sum + p[1], 0) / n;
      return { cx: avgX, cy: avgY, area: 0 };
    }

    cx = cx / (6 * area);
    cy = cy / (6 * area);
    return { cx, cy, area: Math.abs(area) };
  };

  if (type === "Polygon") {
    if (!coordinates || coordinates.length === 0) return null;
    const res = getRingCentroidAndArea(coordinates[0]);
    return [res.cx, res.cy];
  }

  if (type === "MultiPolygon") {
    if (!coordinates || coordinates.length === 0) return null;
    let maxArea = -1;
    let bestCentroid: [number, number] | null = null;
    for (const poly of coordinates) {
      if (!poly || poly.length === 0) continue;
      const res = getRingCentroidAndArea(poly[0]);
      if (res.area > maxArea) {
        maxArea = res.area;
        bestCentroid = [res.cx, res.cy];
      }
    }
    return bestCentroid;
  }

  return null;
}
