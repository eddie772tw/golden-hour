import { RPK_RELOAD, rpkEnabled } from "./rpk.js";
import { loadWeaponGLB, weaponGLBTemplate } from "./shop-weapon-art.js";

const url = new URL("../assets/upstream-weapons/v71369/rpk.glb", import.meta.url);
const slots = { Optic: "optic", Muzzle: "muzzle", Bipod: "underbarrel", Magazine: "magazine", Stock: "stock" };
let asset;

export async function loadRPKArt() {
  if (!rpkEnabled) return false;
  try {
    asset = await loadWeaponGLB(url, { signal: AbortSignal.timeout(5000) });
    return true;
  } catch {
    return false;
  }
}

function setReloadDuration(gun) {
  gun.clips = { ...gun.clips };
  for (const name of ["reload", "reloadEmpty"]) {
    const clip = gun.clips[name];
    const scale = RPK_RELOAD / clip.duration;
    gun.clips[name] = {
      ...clip, duration: RPK_RELOAD,
      events: clip.events.map(event => ({ ...event, t: event.type === "ammo" ? RPK_RELOAD : event.t * scale }))
        .sort((a, b) => a.t - b.t),
      apply(time, pose) { clip.apply(time / scale, pose); },
    };
  }
}

export function mountRPK(THREE, gun, detail, build) {
  if (detail === "view") setReloadDuration(gun);
  if (!asset) return;
  const [stock, variants] = asset.template ??= weaponGLBTemplate(THREE, asset, { scenes: true });
  const stockRifle = stock.getObjectByName("RPK_74");
  const rifle = stockRifle.clone(false);
  for (const part of stockRifle.children) {
    const variant = variants.getObjectByName(build[slots[part.name]]) ?? part;
    const copy = variant.clone(true);
    copy.name = part.name;
    rifle.add(copy);
  }

  const keep = new Set();
  for (const part of [...Object.values(gun.hands ?? {}), gun.parts?.frag, gun.parts?.mag]) {
    part?.traverse(node => keep.add(node));
  }
  gun.root.traverse(node => {
    if (node.isMesh && !keep.has(node)) node.layers.disableAll();
  });
  gun.root.add(rifle);
  const magazine = rifle.getObjectByName("Magazine");
  if (gun.parts?.mag && magazine) {
    gun.parts.mag.clear();
    gun.parts.mag.attach(magazine);
  }
  const sightHeight = build.optic === "rpkscope" ? .163 : .145;
  gun.anchors.muzzle.set(0, .066, build.muzzle === "rpkquiet" ? -1.073 : -.975);
  gun.anchors.sight.set(0, sightHeight, -.145);
  gun.anchors.frontSight = null;
  gun.anchors.eye?.set(0, sightHeight, -.065);
  gun.anchors.gripR?.position.set(.014, -.044, .13);
  gun.anchors.gripL?.position.set(-.023, -.022, -.30);
  gun.adsDist = .08;
}
