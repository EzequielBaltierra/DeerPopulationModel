export { StationTimeline } from './station-timeline.jsx'

export const stations = [
  {
    id: 'Station 01', name: 'Shoreline birch', sourceId: 'MA0399', equipment: ['0399', '0443'], timeline: true, persistent: true,
    x: -60.912293, z: 472.947266, yaw: -0.29, eye: [1.15, 1.72, 6.60], treeScreenX: -1 / 3, tree: 'birch',
    treeSeed: 2028, treePattern: 'B', treeYaw: 4.267881, treeHeight: 14.1726, clearingRadius: 3.4,
    planting: [['fern', -1.45, -0.8, 1.00], ['fern', 1.4, 0.25, 0.80]],
    understory: [
      ['flowers', -60.2, 474.7, 1.4, 5, 1.12], ['flowers', -57.8, 472.1, 2.4, 8, 1.03],
      ['fern', -64.0, 474.2, 2.3, 7, 1.0], ['fern', -59.7, 470.9, 2.1, 5, 0.82],
      ['grass', -58.4, 474.5, 2.8, 10, 0.86],
    ],
  },
  {
    id: 'Station 02', name: 'Eastern slope pine', sourceId: 'MA0404', equipment: ['0404', '0453', '0474'],
    x: 196.823109, z: 318.835331, yaw: 1.13, tree: 'pine', persistent: true,
    treeSeed: 2028, treeYaw: 5.462191, treeHeight: 17.9152, clearingRadius: 3.4, rootDepth: 1.10,
    view: { x: 212, z: 326, clearance: 6.7, aimX: 70, aimZ: 204 },
    planting: [['fern', -1.4, 0.4, 0.88], ['grass', 1.45, 1.05, 0.92]],
    understory: [
      ['flowers', 204.0, 320.1, 2.0, 6, 1.12], ['flowers', 192.8, 297.0, 5.6, 17, 1.16],
      ['fern', 204.1, 323.0, 2.4, 8, 1.05], ['fern', 197.1, 313.0, 3.5, 13, 1.0],
      ['grass', 193.5, 294.7, 5.0, 16, 0.97],
    ],
  },
  {
    id: 'Station 03', name: 'Lake overlook pine', sourceId: 'MA0414', equipment: ['0414', '0461'],
    x: -416.204037, z: 244.969111, yaw: -1.70, tree: 'pine', persistent: true,
    treeSeed: 2028, treeYaw: 4.159435, treeHeight: 17.5655, clearingRadius: 3.4,
    view: { x: -431, z: 243, clearance: 6.9, aimX: 103, aimZ: 154 },
    planting: [['fern', -1.4, -0.2, 1.02], ['fern', 1.15, -0.55, 0.88]],
    understory: [
      ['flowers', -421.3, 246.2, 2.0, 7, 1.11], ['flowers', -414.0, 235.4, 3.2, 10, 1.03],
      ['fern', -419.5, 244.2, 2.5, 10, 1.08], ['fern', -410.9, 240.9, 3.5, 14, 1.0],
      ['grass', -417.4, 239.8, 4.5, 15, 0.96],
    ],
  },
]

export function stationPoint(station, x, z) {
  const c = Math.cos(station.yaw)
  const s = Math.sin(station.yaw)
  return [station.x + x * c + z * s, station.z - x * s + z * c]
}


