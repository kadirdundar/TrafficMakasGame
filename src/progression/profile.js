import {
  DEFAULT_CAR_PRICE,
  DEFAULT_PLATE,
  MAX_UPGRADE_LEVEL,
  PARTS,
  PLATE_PRICE,
  STARTING_COINS,
  TEST_MIN_COINS,
  UPGRADES,
} from './config.js';
import { partCost, upgradeCost } from './performance.js';
import { cleanPlate, parsePlate } from './plate.js';

// The player's save in the new version: coins, cars bought, and per car the upgrade levels,
// the parts (spoilers, rim colours, paint finish, carbon, window film, neon) bought / fitted and
// the number plate, plus the daily login streak and missions (src/progression/daily.js).
// Stored in localStorage under one versioned key; cars are referred to by their car.js id, so
// cars added later simply start out unowned and unupgraded.
//
// v2 is the economy where a new player starts with nothing. v1 saves were made while every
// profile was topped up with test coins, so they are left behind (still in localStorage).
// Opened with ?test in the address the game uses a tester save instead, topped up with
// TEST_MIN_COINS, and the real save is not touched.

export const TEST_MODE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('test');
const STORAGE_KEY = TEST_MODE ? 'otoban_profile_test' : 'otoban_profile_v2';
const SAVE_DELAY_MS = 4000;

// The free car a new player starts in is the weakest one (the car.js with `price: 0`, see
// src/cars/index.js). Until December 2026 that was the Audi A8: everyone who had already opened
// the game by then keeps it. `starter` in the save marks that this was settled, once per save.
const STARTER_ERA = 'passat-b5';
const FORMER_STARTER = 'a8';
// Marks a save that has had the December 2026 top-up to STARTING_COINS, so coins spent after it
// are not refilled on the next visit
const COIN_GRANT = 'million-2026-12';

export function carPrice(car) {
  return car?.price ?? DEFAULT_CAR_PRICE;
}

const PART_KEYS = Object.values(PARTS).map((p) => p.key);
const isObject = (v) => Boolean(v) && typeof v === 'object';

function freshProfile() {
  const parts = Object.fromEntries(PART_KEYS.map((key) => [key, {}]));
  return { coins: STARTING_COINS, totalEarned: 0, owned: [], upgrades: {}, ...parts, plates: {}, daily: {}, starter: null, grant: COIN_GRANT };
}

function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshProfile();
    const data = JSON.parse(raw);
    return {
      coins: Math.max(0, Math.floor(Number(data.coins) || 0)),
      totalEarned: Math.max(0, Math.floor(Number(data.totalEarned) || 0)),
      owned: Array.isArray(data.owned) ? data.owned.filter((id) => typeof id === 'string') : [],
      upgrades: isObject(data.upgrades) ? data.upgrades : {},
      ...Object.fromEntries(PART_KEYS.map((key) => [key, isObject(data[key]) ? data[key] : {}])),
      plates: isObject(data.plates) ? data.plates : {},
      daily: isObject(data.daily) ? data.daily : {},
      starter: typeof data.starter === 'string' ? data.starter : null,
      grant: typeof data.grant === 'string' ? data.grant : null,
    };
  } catch (_) {
    return freshProfile();
  }
}

export class PlayerProfile {
  constructor() {
    this.data = readStored();
    if (TEST_MODE) this.data.coins = Math.max(this.data.coins, TEST_MIN_COINS);
    this.saveTimer = null;
    this.listeners = new Set();
    this.keepFormerStarter();
    this.grantStartingCoins();
  }

  // Everyone gets STARTING_COINS once: an older save with fewer coins is topped up to it
  grantStartingCoins() {
    if (this.data.grant === COIN_GRANT) return;
    this.data.coins = Math.max(this.data.coins, STARTING_COINS);
    this.data.grant = COIN_GRANT;
    this.flush();
  }

  // A player who opened the game while the A8 was the free car (a save, or a car picked in the
  // garage, which the menu stores on every visit) keeps it as theirs
  keepFormerStarter() {
    if (this.data.starter === STARTER_ERA) return;
    let playedBefore = false;
    try {
      playedBefore = localStorage.getItem(STORAGE_KEY) !== null || localStorage.getItem('otoban_selected_car') !== null;
    } catch (_) {}
    if (playedBefore && !this.data.owned.includes(FORMER_STARTER)) this.data.owned.push(FORMER_STARTER);
    this.data.starter = STARTER_ERA;
    this.flush();
  }

  get coins() {
    return this.data.coins;
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  // Starter cars (price 0) are owned by everyone
  owns(car) {
    return carPrice(car) <= 0 || this.data.owned.includes(car.id);
  }

  levels(carId) {
    return { ...this.data.upgrades[carId] };
  }

  level(carId, upgradeId) {
    return Math.min(MAX_UPGRADE_LEVEL, this.data.upgrades[carId]?.[upgradeId] || 0);
  }

  // Coins from driving; saved a few seconds later in one write (see flush)
  earn(amount) {
    const coins = Math.floor(amount);
    if (coins <= 0) return;
    this.data.coins += coins;
    this.data.totalEarned += coins;
    this.scheduleSave();
    this.emit();
  }

  buyCar(car) {
    const price = carPrice(car);
    if (this.owns(car) || this.data.coins < price) return false;
    this.data.coins -= price;
    this.data.owned.push(car.id);
    this.flush();
    this.emit();
    return true;
  }

  nextUpgradeCost(car, upgradeId) {
    const upgrade = UPGRADES.find((u) => u.id === upgradeId);
    return upgrade ? upgradeCost(car, upgrade, this.level(car.id, upgradeId)) : null;
  }

  buyUpgrade(car, upgradeId) {
    const cost = this.nextUpgradeCost(car, upgradeId);
    if (cost === null || !this.owns(car) || this.data.coins < cost) return false;
    this.data.coins -= cost;
    const levels = (this.data.upgrades[car.id] ??= {});
    levels[upgradeId] = this.level(car.id, upgradeId) + 1;
    this.flush();
    this.emit();
    return true;
  }

  // Part of a kind (src/progression/config.js → PARTS) fitted on a car, or that kind's `none`
  fitted(kind, carId) {
    const { key, list, none } = PARTS[kind];
    const id = this.data[key][carId]?.fitted;
    return list.some((p) => p.id === id) ? id : none;
  }

  // Everything fitted on a car: { spoiler, rim, finish, hood, mirrors, tint, neon, plate }
  parts(carId) {
    return {
      ...Object.fromEntries(Object.keys(PARTS).map((kind) => [kind, this.fitted(kind, carId)])),
      plate: this.plate(carId),
    };
  }

  // Number plate on a car: the one bought, or the plate every car comes with
  plate(carId) {
    return cleanPlate(this.data.plates[carId]) ?? DEFAULT_PLATE;
  }

  // A new plate costs PLATE_PRICE each time; `text` in any spacing ("34abc123")
  buyPlate(car, text) {
    const { plate } = parsePlate(text);
    if (!plate || plate === this.plate(car.id) || !this.owns(car) || this.data.coins < PLATE_PRICE) return false;
    this.data.coins -= PLATE_PRICE;
    this.data.plates[car.id] = plate;
    this.flush();
    this.emit();
    return true;
  }

  ownsPart(car, kind, id) {
    const { key, list } = PARTS[kind];
    const part = list.find((p) => p.id === id);
    return Boolean(part) && (part.price <= 0 || Boolean(this.data[key][car.id]?.owned?.includes(id)));
  }

  // Buys the part if needed and fits it; one bought stays the car's and swaps back for free
  fitPart(car, kind, id) {
    const { key, list, none } = PARTS[kind];
    const part = list.find((p) => p.id === id);
    if (!part || !this.owns(car)) return false;
    const entry = (this.data[key][car.id] ??= { owned: [], fitted: none });
    if (!this.ownsPart(car, kind, id)) {
      const cost = partCost(car, part);
      if (this.data.coins < cost) return false;
      this.data.coins -= cost;
      entry.owned = [...(entry.owned || []), id];
    }
    entry.fitted = id;
    this.flush();
    this.emit();
    return true;
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (_) {}
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }
}
