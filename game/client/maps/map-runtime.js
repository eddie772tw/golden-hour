import { BUILTIN_HOTEL, isBakedHotel, loadMapData, loadMapSceneBytes } from "./map-assets.js";
import { decodeMapScene } from "./gltf-scene.js";

const noop = () => {};

function buildWorld(runtime, data) {
  const world = runtime.createWorld();
  for (const { min, max, noMove = false, noRay = false, surf = "concrete" } of data.world.colliders) {
    world.addCollider(...min, ...max, surf, { noMove, noRay });
  }

  const nav = runtime.createNav(world);
  for (const { pos } of data.world.nodes) nav.add(...pos);
  for (const node of nav.nodes) {
    for (const to of data.world.nodes[node.i].links) {
      const other = nav.nodes[to];
      node.links.push({ to, c: Math.hypot(node.x - other.x, node.y - other.y, node.z - other.z) });
    }
  }
  const reached = new Set([0]), queue = [0];
  for (const index of queue) {
    for (const { to } of nav.nodes[index].links) {
      if (!reached.has(to)) reached.add(to), queue.push(to);
    }
  }
  nav.islands = nav.nodes.filter(node => !reached.has(node.i)).map(node => node.i);

  const spawns = data.gameplay.spawns.map(({ pos: [x, y, z], yaw = 0, team: side }) => ({ x, y, z, yaw, side }));
  return { world, nav, spawns };
}

export async function prepareMap(gh, ref, { signal } = {}) {
  const runtime = gh.debug.mapRuntime;
  signal?.throwIfAborted();
  // The browser's hotel world is generated in the core with its original props,
  // breakable panes and navigation. The legacy hotel references use it as-is.
  if (ref.id === "hotel" && [BUILTIN_HOTEL.version, "2"].includes(ref.version)) {
    return { ref, dispose: noop };
  }

  const data = await loadMapData(ref, { signal });
  const bakedHotel = isBakedHotel(ref);
  if (!bakedHotel && data.manifest.clientScene !== "gltf") throw Error("Unsupported map scene");
  const { background, fogColor, fogDensity } = data.manifest.environment ?? {};
  if (![background, fogColor].every(value => /^[a-f0-9]{6}$/.test(value)) ||
      !Number.isFinite(fogDensity) || fogDensity < 0) throw Error("Invalid map environment");

  const bytes = await loadMapSceneBytes(data.manifest, { signal });
  const { world, nav, spawns } = buildWorld(runtime, data);
  const scene = await decodeMapScene(runtime.THREE, bytes, signal);
  if (bakedHotel) {
    const staticGroup = scene.root.getObjectByName("hotel-static");
    if (scene.root.userData.ghHotel?.schema !== 2 || !staticGroup ||
        !staticGroup.children.some(node => node.userData.ghWorldMesh)) {
      scene.dispose();
      throw Error("Invalid baked hotel scene");
    }
    for (const node of scene.root.children) node.visible = node === staticGroup;
    for (const node of staticGroup.children) node.visible = !!(node.userData.ghWorldMesh || node.userData.ghAO);
  }
  return { ref, data, world, nav, spawns, scene, dispose: scene.dispose };
}

function swapWorld({ world, nav, physics }, collision, routes) {
  world.cols = collision.cols;
  world.grid = collision.grid;
  world._q.length = world._rayQ.length = physics._cands.length = 0;
  world.groundCol = null;
  nav.nodes = routes.nodes;
  nav.islands = routes.islands;
}

function invalidateFrame(gfx) {
  gfx._reflectAt = null;
  gfx._shadowAt = 0;
  gfx._hasPrev = false;
  gfx.renderer.shadowMap.needsUpdate = true;
}

function collisionKey(box) {
  return [box.x0, box.y0, box.z0, box.x1, box.y1, box.z1]
    .map(coordinate => Math.round(coordinate * 100000)).concat(box.noMove, box.noRay).join(",");
}

function bindHotelCollision(imported, native, panes, descriptors) {
  const fields = ["id", "axis", "pos", "a0", "a1", "y0", "y1", "nx", "ny", "support"];
  if (!Array.isArray(descriptors) || descriptors.length !== panes.length ||
      !panes.every((pane, index) => fields.every(field => pane[field] === descriptors[index]?.[field])))
    throw Error("Baked hotel glass does not match the native hotel panes");

  const replacement = new Map(), hooks = new Map();
  for (const box of native.cols) {
    if (box.pane || box.water) {
      const slot = imported.addCollider(box.x0, box.y0, box.z0, box.x1, box.y1, box.z1, box.surf);
      replacement.set(slot, box);
    } else if (box.onShot || box.onBlast) {
      const key = collisionKey(box);
      if (!hooks.has(key)) hooks.set(key, []);
      hooks.get(key).push(box);
    }
  }
  for (const box of imported.cols) {
    if (replacement.has(box)) continue;
    const match = hooks.get(collisionKey(box))?.shift();
    if (match) replacement.set(box, match);
  }
  if ([...hooks.values()].some(boxes => boxes.length))
    throw Error("Baked hotel collision does not match the native interactive objects");

  const resolve = box => replacement.get(box) ?? box;
  const collision = {
    cols: imported.cols.map(resolve),
    grid: new Map([...imported.grid].map(([key, boxes]) => [key, boxes.map(resolve)])),
  };
  const orders = [];
  for (const [slot, box] of replacement) {
    orders.push([box, box._rayOrder]);
    box._rayOrder = slot._rayOrder;
  }
  return { collision, restore() {
    for (const [box, order] of orders) box._rayOrder = order;
  } };
}

function installBakedHotel(gh, prepared) {
  const debug = gh.debug;
  const { ctx, mapRuntime: runtime, world, nav, gfx, match, glass, physics, fx } = debug;
  const { root } = prepared.scene;
  const oldWorld = { cols: world.cols, grid: world.grid };
  const oldNav = { nodes: nav.nodes, islands: nav.islands };
  const oldK9 = { nn: match.k9.nn, D: match.k9.D, NX: match.k9.NX };
  const oldAppearance = { background: gfx.scene.background, fog: gfx.scene.fog };
  const oldSpawns = match.mapSpawns, oldName = ctx.hud.map.mapName;
  const staticRoots = [...world.meshes, world.aoMesh].filter(node => node?.parent === gfx.scene);
  const replacedMaterials = new Map();
  let bound, mounted = true;

  function clear() {
    if (!mounted) return;
    mounted = false;
    runtime.active = null;
    physics.reset();
    glass.reset();
    fx.reset?.();
    bound?.restore();
    for (const [node, material] of replacedMaterials) node.material = material;
    prepared.dispose();
    gfx.scene.add(...staticRoots);
    Object.assign(gfx.scene, oldAppearance);
    swapWorld(debug, oldWorld, oldNav);
    Object.assign(match.k9, oldK9);
    match.mapSpawns = oldSpawns;
    ctx.hud.map.mapName = oldName;
    invalidateFrame(gfx);
    ctx.hud.map.build(world, ctx.hotel);
  }

  try {
    glass.reset();
    physics.reset();
    fx.reset?.();
    bound = bindHotelCollision(prepared.world, world, glass.panes, prepared.data.world.glass);
    // The baked structural meshes share the native reflection materials on the floors.
    root.traverse(node => {
      const material = runtime.hotelReflectionMaterials.get(node.material?.name);
      if (material) {
        replacedMaterials.set(node, node.material);
        node.material = material;
      }
    });
    gfx.scene.remove(...staticRoots);
    gfx.scene.add(root);
    const { background, fogColor, fogDensity } = prepared.data.manifest.environment;
    gfx.scene.background = new runtime.THREE.Color("#" + background);
    gfx.scene.fog = new runtime.THREE.FogExp2("#" + fogColor, fogDensity);
    swapWorld(debug, bound.collision, prepared.nav);
    Object.assign(match.k9, { nn: nav.nodes.length, D: null, NX: null });
    match.mapSpawns = prepared.spawns;
    ctx.hud.map.mapName = prepared.data.manifest.name;
    ctx.hud.map.build(world, ctx.hotel);
    invalidateFrame(gfx);
    runtime.active = prepared;
    return clear;
  } catch (error) {
    clear();
    throw error;
  }
}

// Called between rounds by training or multiplayer. This preserves references
// held by physics, native operators, scene code and the network engine.
export function installMap(gh, prepared) {
  const { mapRuntime: runtime, ctx, world, nav, gfx, match, glass, physics, fx } = gh.debug;
  if (runtime.active) throw Error("Clear the installed map before changing maps");
  if (!prepared.scene) return noop;
  if (isBakedHotel(prepared.ref)) return installBakedHotel(gh, prepared);

  const { scene } = gfx, { THREE } = runtime;
  const { sun, root, indoor } = prepared.scene;
  const { background, fogColor, fogDensity } = prepared.data.manifest.environment;
  const hotel = ctx.hotel;
  glass.reset();
  physics.reset();
  fx.reset?.();

  const hotelWorld = { cols: world.cols, grid: world.grid };
  const hotelNav = { nodes: nav.nodes, islands: nav.islands };
  const hotelK9 = { nn: match.k9.nn, D: match.k9.D, NX: match.k9.NX };
  const hotelEnvironment = { background: scene.background, fog: scene.fog, environmentIntensity: scene.environmentIntensity };
  const hotelBehavior = { pool: hotel.pool, inPool: hotel.inPool, indoor: hotel.indoor, update: hotel.update, lights: hotel.lights, mapScene: hotel.mapScene };
  const hotelPanes = glass.panes, hotelBodies = physics.bodies, hotelProps = physics.props;
  const preRender = gfx.preRender, fxSun = fx.sun, updateSun = gfx.onQuality;
  let installed = true;

  function clear() {
    if (!installed) return;
    installed = false;
    runtime.active = null;
    physics.reset();
    fx.reset?.();
    prepared.dispose();
    scene.add(...runtime.hotelRoots);
    swapWorld(gh.debug, hotelWorld, hotelNav);
    Object.assign(match.k9, hotelK9);
    Object.assign(scene, hotelEnvironment);
    Object.assign(hotel, hotelBehavior);
    glass.panes = hotelPanes;
    physics.bodies = hotelBodies;
    physics.props = hotelProps;
    gfx.preRender = preRender;
    gfx.onQuality = updateSun;
    fx.sun = fxSun;
    match.mapSpawns = null;
    ctx.hud.map.mapName = null;
    invalidateFrame(gfx);
    ctx.hud.map.build(world, hotel);
  }

  try {
    scene.remove(...runtime.hotelRoots);
    scene.add(root);
    scene.background = new THREE.Color("#" + background);
    scene.fog = new THREE.FogExp2("#" + fogColor, fogDensity);
    scene.environmentIntensity = 0;
    gfx.preRender = null;
    gfx.onQuality = quality => {
      updateSun?.(quality);
      if (!sun?.castShadow || sun.shadow.mapSize.x === quality.shadow) return;
      sun.shadow.mapSize.setScalar(quality.shadow);
      sun.shadow.dispose();
      sun.shadow.map = null;
    };
    gfx.onQuality(gfx.q);
    fx.sun = null;
    Object.assign(hotel, { pool: null, inPool: () => false, indoor: () => indoor, update: [], lights: {}, mapScene: prepared.scene });
    glass.panes = [];
    physics.bodies = [];
    physics.props = [];
    swapWorld(gh.debug, prepared.world, prepared.nav);
    // These imported graphs are much denser than the hotel's. K9 uses native
    // on-demand A* here, without building hotel-style all-pairs tables.
    Object.assign(match.k9, { nn: nav.nodes.length, D: null, NX: null });
    match.mapSpawns = prepared.spawns;
    ctx.hud.map.mapName = prepared.data.manifest.name;
    ctx.hud.map.build(world, hotel);
    invalidateFrame(gfx);
    runtime.active = prepared;
    return clear;
  } catch (error) {
    clear();
    throw error;
  }
}
