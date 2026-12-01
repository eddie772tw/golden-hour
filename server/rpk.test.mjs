import test from "node:test";
import assert from "node:assert/strict";
import { Career } from "./career.mjs";
import { Room } from "./room.mjs";
import { decodeSnapshot } from "../game/client/net.js";
import { emptyProfile, loadout, profile } from "../game/client/progress-ledger.js";
import { ADS } from "../game/client/simulation.js";

test("RPK uses server ammo and damage, preserves its seat, and falls back for older peers", () => {
  const career = new Career();
  try {
    const room = new Room("regular", 480000, career);
    const events = [], olderEvents = [];
    const peer = { send: event => events.push(event) };
    const capabilities = { communityWeaponVersion: 2, communityRpk: true };
    const shooter = room.join(peer, capabilities, "new");
    const older = room.join({ send: event => olderEvents.push(event) }, { communityWeaponVersion: 2 }, "old");
    assert.ok(events[0].weapons.some(weapon => weapon.id === "rpk"));
    assert.ok(olderEvents[0].weapons.some(weapon => weapon.id === "m200"));
    assert.ok(!olderEvents[0].weapons.some(weapon => weapon.id === "rpk"));
    room.command(older, { type: "equip", weapon: "rpk" });
    assert.equal(older.weapon, "ar");
    assert.ok(olderEvents.some(event => event.code === "error.weapon_locked"));

    Object.assign(shooter, { x: 0, y: 0, z: 7.6, hp: 1000 });
    Object.assign(older, { x: 0, y: 0, z: 6.3, hp: 100 });
    room.command(shooter, { type: "equip", weapon: "rpk" });
    const seen = viewer => decodeSnapshot(room.packet(viewer)).players.find(player => player.id === shooter.id)?.weapon;
    assert.equal(seen(shooter), "rpk");
    assert.equal(seen(older), "ar");
    assert.equal(shooter.ammo, 40);
    assert.equal(shooter.reserve, 120);

    shooter.input.buttons = ADS;
    const shot = { type: "shot", yaw: 0, pitch: 0, damage: 999, pellets: 40 };
    room.command(shooter, shot);
    room.command(shooter, shot);
    assert.equal(older.hp, 78);
    assert.equal(shooter.ammo, 39);
    assert.ok(events.some(event => event.type === "shot" && event.weapon === "rpk"));
    assert.ok(olderEvents.some(event => event.type === "shot" && event.weapon === "ar"));

    shooter.peer = null;
    assert.equal(room.join(peer, { ...capabilities, resume: shooter.token }, "new"), shooter);
    assert.equal(shooter.weapon, "rpk");
    assert.equal(shooter.ammo, 39);
    room.command(shooter, { type: "reload" });
    for (let tick = 0; tick < 169; tick++) room.step();
    assert.equal(shooter.ammo, 40);
    assert.equal(shooter.reserve, 119);
  } finally {
    career.db.close();
  }
});

test("existing profiles gain a zero RPK counter and keep the RPK loadout when saved", () => {
  const save = emptyProfile();
  delete save.weapons.rpk;
  save.kills = 3;
  save.weapons.ar.kills = 3;
  const upgraded = profile(save);
  assert.deepEqual(upgraded.weapons.rpk, { kills: 0, headshots: 0 });
  assert.equal(upgraded.weapons.ar.kills, 3);
  const build = { optic: "rpkscope", magazine: "rpk75" };
  const selected = loadout({ primary: "rpk", builds: { rpk: build } });
  assert.equal(selected.primary, "rpk");
  assert.deepEqual(selected.builds.rpk, build);
});
