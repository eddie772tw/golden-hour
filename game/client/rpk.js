import { LATEST_ORIGINAL } from "./original-v60115.js";
import { serverTarget } from "./server-target.js";

export const RPK = Object.freeze({
  id: "rpk", name: "RPK LIGHT MACHINE GUN", cls: "LIGHT MACHINE GUN", auto: true,
  rpm: 600, dmg: [22, 15], range: [26, 125], head: 1.45, mag: 40, reserve: 120,
  adsTime: .34, zoom: 1.2, sprintOut: .27, hip: [2, 5], ads: .24, pellets: 1,
  recoil: { v: 2.8, h: 1.05, rec: 5.8, climb: .64, first: 1.2, punch: 1.05 },
  kick: 2, mobility: .77, adsMove: .62, casing: 1, flash: .8, shake: .14, impulse: 6,
});
export const RPK_RELOAD = 2.8;
export const rpkEnabled = !serverTarget.original || serverTarget.weaponFormat === LATEST_ORIGINAL;

const parts = {
  optic: { irons: null, rpkprism: "RPK PRISM", rpkscope: "RPK SCOPE" },
  muzzle: { none: null, rpkbrake: "RPK BRAKE", rpkquiet: "RPK SUPPRESSOR" },
  underbarrel: { rpkbipod: "FACTORY BIPOD", rpkfold: "FOLDING BIPOD" },
  magazine: { rpk40: "FACTORY MAGAZINE", rpk75: "DRUM MAGAZINE BODY", rpkfast: "QUICK-CHANGE MAGAZINE BODY" },
  stock: { rpkwood: "WOOD STOCK", rpkfoldstock: "FOLDING STOCK" },
};

export function configureRPK(specs, choices, attachments, weapons, primaries) {
  specs.rpk = RPK;
  choices.rpk = Object.fromEntries(Object.entries(parts).map(([slot, options]) => {
    for (const [id, name] of Object.entries(options)) {
      if (name) attachments[slot][id] = { name, desc: "APPEARANCE ONLY", mods: {} };
    }
    return [slot, Object.keys(options)];
  }));
  if (rpkEnabled) {
    weapons.push("rpk");
    primaries.push("rpk");
  }
}
