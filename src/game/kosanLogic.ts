export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY?: number;
}

export interface PlayerKinematics {
  x: number;
  y: number;
  z: number;
  vy: number;
  rotY: number;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
}

export interface MoveInput {
  forward: number; // -1..1
  right: number;   // -1..1
  sprint: boolean;
  jumpJustPressed: boolean;
  jumpHeld: boolean;
  cameraYaw: number;
}

export const WORLD_BOUNDS = {
  minX: -96,
  maxX: 96,
  minZ: -75,
  maxZ: 75,
};

export const PLAYER_RADIUS = 0.45;
export const WALK_SPEED = 5.4;
export const SPRINT_SPEED = 9.0;
export const JUMP_VELOCITY = 7.8;
export const GRAVITY = 21.0;

/**
 * Resolves 2D circle vs AABB collision in the XZ plane so the player
 * slides smoothly along walls without penetrating buildings or props.
 */
export function resolveCircleAABBCollision(
  x: number,
  z: number,
  radius: number,
  colliders: readonly AABB[],
  bounds = WORLD_BOUNDS,
): { x: number; z: number } {
  let px = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, x));
  let pz = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, z));

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      const closestX = Math.max(box.minX, Math.min(px, box.maxX));
      const closestZ = Math.max(box.minZ, Math.min(pz, box.maxZ));
      const dx = px - closestX;
      const dz = pz - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          px += (dx / dist) * overlap;
          pz += (dz / dist) * overlap;
        } else {
          // Inside AABB: push out along shallowest axis
          const penLeft = Math.abs(px - box.minX);
          const penRight = Math.abs(box.maxX - px);
          const penTop = Math.abs(pz - box.minZ);
          const penBottom = Math.abs(box.maxZ - pz);
          const minPen = Math.min(penLeft, penRight, penTop, penBottom);
          if (minPen === penLeft) px = box.minX - radius;
          else if (minPen === penRight) px = box.maxX + radius;
          else if (minPen === penTop) pz = box.minZ - radius;
          else pz = box.maxZ + radius;
        }
      }
    }
  }

  px = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, px));
  pz = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, pz));
  return { x: px, z: pz };
}

/**
 * Shortest angular interpolation in radians.
 */
export function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Steps player movement, jumping (with coyote time + input buffering + variable jump cut),
 * gravity, and wall collision.
 */
export function stepPlayerPhysics(
  state: PlayerKinematics,
  input: MoveInput,
  dt: number,
  colliders: readonly AABB[],
): PlayerKinematics {
  const clampedDt = Math.min(Math.max(dt, 0), 0.05);
  let { x, y, z, vy, rotY, grounded, coyoteTimer, jumpBufferTimer } = state;

  coyoteTimer = grounded ? 0.1 : Math.max(0, coyoteTimer - clampedDt);
  jumpBufferTimer = input.jumpJustPressed
    ? 0.12
    : Math.max(0, jumpBufferTimer - clampedDt);

  // Camera-relative movement direction in XZ plane
  const sinY = Math.sin(input.cameraYaw);
  const cosY = Math.cos(input.cameraYaw);
  // Forward vector from camera toward look target is (-sinY, -cosY)
  let moveX = input.forward * -sinY + input.right * cosY;
  let moveZ = input.forward * -cosY + input.right * -sinY;
  const moveLen = Math.hypot(moveX, moveZ);

  if (moveLen > 1e-4) {
    moveX /= moveLen;
    moveZ /= moveLen;
    const speed = input.sprint ? SPRINT_SPEED : WALK_SPEED;
    x += moveX * speed * clampedDt;
    z += moveZ * speed * clampedDt;
    const targetRot = Math.atan2(moveX, moveZ);
    rotY = lerpAngle(rotY, targetRot, 1 - Math.exp(-14 * clampedDt));
  }

  if (jumpBufferTimer > 0 && coyoteTimer > 0) {
    vy = JUMP_VELOCITY;
    grounded = false;
    coyoteTimer = 0;
    jumpBufferTimer = 0;
  }

  if (!input.jumpHeld && vy > 0) {
    vy *= Math.pow(0.45, clampedDt * 12);
  }

  vy -= GRAVITY * clampedDt;
  y += vy * clampedDt;

  if (y <= 0) {
    y = 0;
    vy = 0;
    grounded = true;
  } else {
    grounded = false;
  }

  const resolved = resolveCircleAABBCollision(x, z, PLAYER_RADIUS, colliders);
  return {
    x: resolved.x,
    y,
    z: resolved.z,
    vy,
    rotY,
    grounded,
    coyoteTimer,
    jumpBufferTimer,
  };
}

/**
 * Proximity audio curve:
 * - distance <= 5  -> 1.0 (full clear volume)
 * - 5 < distance < 20 -> smooth falloff down to 0
 * - distance >= 20 -> 0.0 (silent)
 */
export function computeProximityVolume(distance: number): number {
  if (distance <= 5) return 1;
  if (distance >= 20) return 0;
  const t = (distance - 5) / 15;
  return Math.max(0, Math.min(1, 1 - t));
}

/**
 * Returns true if the player's last heartbeat is within the active timeout (15 seconds).
 */
export function isPlayerActive(
  lastSeenMs: number,
  nowMs: number,
  timeoutMs = 15000,
): boolean {
  return nowMs - lastSeenMs <= timeoutMs;
}

/**
 * Validates if a Firebase RTDB URL has been configured beyond the placeholder.
 */
export function isValidFirebaseUrl(url: string): boolean {
  if (!url || url.includes('TEMPEL_URL_FIREBASE_KAMU_DI_SINI')) return false;
  return /^https:\/\/[a-zA-Z0-9.-]+\.(firebaseio\.com|firebasedatabase\.app)(\/.*)?$/.test(
    url.trim(),
  );
}

// ============================================================================
// KOSAN MANAGEMENT & CO-OP PURE LOGIC
// ============================================================================

export type CoopRole = 'juragan' | 'penjaga';
export type UnitStatus = 'kosong' | 'calon_penyewa' | 'terisi' | 'menunggak' | 'rusak' | 'kotor' | 'jatuh_tempo';
export type UpgradeId = 'kasur' | 'ac' | 'wifi' | 'km_dalam';

export interface UpgradeSpec {
  id: UpgradeId;
  label: string;
  cost: number;
  rentBonus: number;
  satisfactionBonus: number;
}

export const UPGRADE_CATALOG: Record<UpgradeId, UpgradeSpec> = {
  kasur: {
    id: 'kasur',
    label: 'Kasur Empuk',
    cost: 120000,
    rentBonus: 40000,
    satisfactionBonus: 0.25,
  },
  ac: {
    id: 'ac',
    label: 'Kipas / AC',
    cost: 220000,
    rentBonus: 65000,
    satisfactionBonus: 0.35,
  },
  wifi: {
    id: 'wifi',
    label: 'WiFi Kos',
    cost: 100000,
    rentBonus: 35000,
    satisfactionBonus: 0.25,
  },
  km_dalam: {
    id: 'km_dalam',
    label: 'Kamar Mandi Dalam',
    cost: 320000,
    rentBonus: 90000,
    satisfactionBonus: 0.4,
  },
};

export interface KosUnit {
  id: string;
  name: string;
  kind: 'kos' | 'kontrakan';
  baseRent: number;
  hargaSewa?: number;
  levelFasilitas?: number;
  status: UnitStatus;
  tenantName?: string | null;
  namaPenyewa?: string | null;
  tenantIsPlayer?: boolean;
  satisfaction: number; // 1..5
  upgrades: Partial<Record<UpgradeId, boolean>>;
  overdueAmount: number;
}

export interface MaintenanceTask {
  id: string;
  type: 'sampah' | 'keran' | 'lampu';
  label: string;
  x: number;
  z: number;
  penalty: number;
}

export interface PingLokasi {
  x: number;
  y: number;
  z: number;
  pesan: string;
  waktu: number;
}

export const DAY_DURATION_MS = 90_000; // 1 hari = 90 detik
export const INITIAL_KAS_BERSAMA = 5_000_000;
export const PING_DURATION_MS = 15_000;

export function getRoleMoveMultiplier(role: CoopRole): number {
  return role === 'penjaga' ? 1.2 : 1.0;
}

export function getBikeMoveMultiplier(onBike: boolean): number {
  return onBike ? 2.0 : 1.0;
}

export function getRoleUpgradeCost(baseCost: number, role: CoopRole): number {
  return role === 'juragan' ? Math.round(baseCost * 0.85) : baseCost;
}

export function getRepairSpeedMultiplier(role: CoopRole, hasNearbyCoopPartner: boolean): number {
  const roleFactor = role === 'penjaga' ? 2 : 1;
  const coopFactor = hasNearbyCoopPartner ? 2 : 1;
  return roleFactor * coopFactor;
}

export function formatPlayerRoleLabel(name: string, role: CoopRole): string {
  const cleanName = (name || 'Warga').trim() || 'Warga';
  const tag = role === 'penjaga' ? '[Penjaga]' : '[Juragan]';
  return `${tag} ${cleanName}`;
}

export function isFirstSortedPlayerHost(localPlayerId: string, remotePlayerIds: readonly string[]): boolean {
  const allIds = [localPlayerId, ...remotePlayerIds].filter(Boolean).sort();
  return allIds[0] === localPlayerId;
}

export function isPingActive(ping: PingLokasi | null | undefined, nowMs: number, durationMs = PING_DURATION_MS): boolean {
  if (!ping || !ping.waktu) return false;
  const age = nowMs - ping.waktu;
  return age >= -5000 && age <= durationMs;
}

export function calculateUnitDailyRent(unit: KosUnit): number {
  let rent = unit.hargaSewa ?? unit.baseRent;
  for (const key of Object.keys(UPGRADE_CATALOG) as UpgradeId[]) {
    if (unit.upgrades?.[key]) {
      rent += UPGRADE_CATALOG[key].rentBonus;
    }
  }
  return rent;
}

export function calculateTotalDailyIncome(units: readonly KosUnit[]): number {
  let total = 0;
  for (const u of units) {
    if (u.status === 'terisi' || u.status === 'menunggak' || u.status === 'jatuh_tempo') {
      total += calculateUnitDailyRent(u);
    }
  }
  return total;
}

export function calculateKosRating(
  units: readonly KosUnit[],
  tasks: readonly MaintenanceTask[],
): number {
  if (units.length === 0) return 3.0;
  let baseSum = 0;
  let activeCount = 0;

  for (const u of units) {
    let unitScore = 3.4;
    for (const key of Object.keys(UPGRADE_CATALOG) as UpgradeId[]) {
      if (u.upgrades?.[key]) {
        unitScore += UPGRADE_CATALOG[key].satisfactionBonus;
      }
    }
    if (u.status === 'rusak' || u.status === 'kotor') unitScore -= 0.9;
    if (u.status === 'menunggak' || u.status === 'jatuh_tempo') unitScore -= 0.3;
    if (u.status === 'terisi') unitScore = (unitScore + u.satisfaction) / 2;
    baseSum += Math.max(1, Math.min(5, unitScore));
    activeCount++;
  }

  let avg = baseSum / activeCount;
  for (const t of tasks) {
    avg -= t.penalty || 0.25;
  }
  return Math.round(Math.max(1, Math.min(5, avg)) * 10) / 10;
}

export function applyUnitUpgrade(
  kas: number,
  unit: KosUnit,
  upgradeId: UpgradeId,
  role: CoopRole = 'penjaga',
): { ok: boolean; kas: number; unit: KosUnit; cost: number; reason?: string } {
  const spec = UPGRADE_CATALOG[upgradeId];
  if (!spec) return { ok: false, kas, unit, cost: 0, reason: 'Upgrade tidak ditemukan.' };
  if (unit.upgrades?.[upgradeId]) {
    return { ok: false, kas, unit, cost: 0, reason: 'Fasilitas sudah terpasang.' };
  }
  const actualCost = getRoleUpgradeCost(spec.cost, role);
  if (kas < actualCost) {
    return { ok: false, kas, unit, cost: actualCost, reason: 'Kas Bersama belum cukup.' };
  }
  const updatedUpgrades = { ...(unit.upgrades || {}), [upgradeId]: true };
  const facilityCount = Object.values(updatedUpgrades).filter(Boolean).length;
  const updatedUnit: KosUnit = {
    ...unit,
    upgrades: updatedUpgrades,
    levelFasilitas: 1 + facilityCount,
    satisfaction: Math.min(5, Math.round((unit.satisfaction + spec.satisfactionBonus) * 10) / 10),
  };
  return { ok: true, kas: kas - actualCost, unit: updatedUnit, cost: actualCost };
}

export function processDayTransition(
  kas: number,
  units: readonly KosUnit[],
  rng: () => number = Math.random,
): { kas: number; units: KosUnit[]; collected: number; overdueCount: number } {
  let nextKas = kas;
  let collected = 0;
  let overdueCount = 0;

  const nextUnits = units.map((u) => {
    const dailyRent = calculateUnitDailyRent(u);
    if (u.status === 'terisi') {
      if (rng() < 0.28) {
        overdueCount++;
        return {
          ...u,
          status: 'menunggak' as UnitStatus,
          overdueAmount: dailyRent,
        };
      }
      nextKas += dailyRent;
      collected += dailyRent;
      return u;
    }
    if (u.status === 'menunggak' || u.status === 'jatuh_tempo') {
      overdueCount++;
      return {
        ...u,
        overdueAmount: (u.overdueAmount || dailyRent) + dailyRent,
        satisfaction: Math.max(1, Math.round((u.satisfaction - 0.3) * 10) / 10),
      };
    }
    return u;
  });

  return { kas: nextKas, units: nextUnits, collected, overdueCount };
}

export type GameMode = 'single' | 'coop';

export const MAX_COOP_PLAYERS = 2;
export const SINGLEPLAYER_SAVE_KEY = 'kos_singleplayer_save';

export interface RoomPlayerRecord {
  id: string;
  name?: string;
  role?: CoopRole;
  lastSeen?: number;
}

export interface RoomMetaRecord {
  roomId?: string;
  isPublic?: boolean;
  maxPlayers?: number;
  createdAt?: number;
  hostName?: string;
}

export interface RoomRecord {
  meta?: RoomMetaRecord;
  players?: Record<string, RoomPlayerRecord>;
}

export interface PublicRoomSummary {
  roomId: string;
  hostName: string;
  hostRole: CoopRole;
  playerCount: number;
  maxPlayers: number;
  createdAt: number;
}

export function normalizeRoomCode(raw: string): string {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function generateRoomCode(rng: () => number = Math.random): string {
  const num = Math.floor(10000 + rng() * 90000);
  return String(Math.min(99999, Math.max(10000, num)));
}

export function filterActiveRoomPlayers(
  playersMap: Record<string, RoomPlayerRecord> | null | undefined,
  nowMs: number,
  timeoutMs = 15_000,
): RoomPlayerRecord[] {
  if (!playersMap) return [];
  const active: RoomPlayerRecord[] = [];
  for (const [id, data] of Object.entries(playersMap)) {
    if (!data) continue;
    if (isPlayerActive(data.lastSeen || 0, nowMs, timeoutMs)) {
      active.push({ ...data, id: data.id || id });
    }
  }
  return active;
}

export function canJoinCoopRoom(
  playersMap: Record<string, RoomPlayerRecord> | null | undefined,
  localPlayerId: string,
  nowMs: number,
  maxPlayers = MAX_COOP_PLAYERS,
): { ok: boolean; activeCount: number; reason?: string } {
  const active = filterActiveRoomPlayers(playersMap, nowMs);
  const others = active.filter((p) => p.id !== localPlayerId);
  if (others.length >= maxPlayers) {
    return {
      ok: false,
      activeCount: others.length,
      reason: `Room sudah penuh (Maksimal ${maxPlayers} Pemain)`,
    };
  }
  return { ok: true, activeCount: others.length };
}

export function getPublicJoinableRooms(
  roomsMap: Record<string, RoomRecord> | null | undefined,
  nowMs: number,
): PublicRoomSummary[] {
  if (!roomsMap) return [];
  const results: PublicRoomSummary[] = [];
  for (const [roomId, room] of Object.entries(roomsMap)) {
    if (!room || room.meta?.isPublic === false) continue;
    const maxPlayers = room.meta?.maxPlayers || MAX_COOP_PLAYERS;
    const active = filterActiveRoomPlayers(room.players, nowMs);
    if (active.length === 1 && active.length < maxPlayers) {
      const host = active[0];
      results.push({
        roomId: normalizeRoomCode(roomId),
        hostName: host.name || room.meta?.hostName || 'Warga Kos',
        hostRole: host.role === 'penjaga' ? 'penjaga' : 'juragan',
        playerCount: active.length,
        maxPlayers,
        createdAt: room.meta?.createdAt || 0,
      });
    }
  }
  return results.sort((a, b) => b.createdAt - a.createdAt);
}

export function formatTeammateStatus(
  remotePlayers: readonly { name?: string; role?: CoopRole }[],
  roomId: string,
): { connected: boolean; text: string } {
  if (remotePlayers.length > 0) {
    const partner = remotePlayers[0];
    const roleLabel = partner.role === 'penjaga' ? 'Penjaga Kos' : 'Juragan Kos';
    const name = (partner.name || 'Warga').trim() || 'Warga';
    return {
      connected: true,
      text: `Rekan: ${name} [${roleLabel}] - Online`,
    };
  }
  return {
    connected: false,
    text: `Menunggu rekan bergabung... Kode Room: ${normalizeRoomCode(roomId)}`,
  };
}

export type BukuFilterTab = 'all' | 'kos' | 'kontrakan';

export function createDefault16Units(): KosUnit[] {
  const units: KosUnit[] = [];
  for (let i = 1; i <= 6; i++) {
    const upgrades: Partial<Record<UpgradeId, boolean>> = i === 1 ? { kasur: true } : {};
    units.push({
      id: `kos_0${i}`,
      name: `Kamar Kos A${i}`,
      kind: 'kos',
      baseRent: 600_000,
      hargaSewa: i === 1 ? 640_000 : 600_000,
      levelFasilitas: i === 1 ? 2 : 1,
      status: i === 1 ? 'terisi' : i === 2 ? 'menunggak' : i === 3 ? 'rusak' : i === 4 ? 'calon_penyewa' : 'kosong',
      namaPenyewa: i === 1 ? 'Mas Joko' : i === 2 ? 'Mbak Dewi' : i === 4 ? 'Rizky Pratama' : null,
      tenantName: i === 1 ? 'Mas Joko' : i === 2 ? 'Mbak Dewi' : i === 4 ? 'Rizky Pratama' : null,
      satisfaction: i === 1 ? 4.2 : i === 2 ? 3.7 : 4.0,
      upgrades,
      overdueAmount: i === 2 ? 600_000 : 0,
      tenantIsPlayer: false,
    });
  }
  units.push({
    id: 'kontrakan_a',
    name: 'Kontrakan A',
    kind: 'kontrakan',
    baseRent: 1_200_000,
    hargaSewa: 1_235_000,
    levelFasilitas: 2,
    status: 'terisi',
    namaPenyewa: 'Pak Hendra',
    tenantName: 'Pak Hendra',
    satisfaction: 4.3,
    upgrades: { wifi: true },
    overdueAmount: 0,
    tenantIsPlayer: false,
  });
  units.push({
    id: 'kontrakan_b',
    name: 'Kontrakan B',
    kind: 'kontrakan',
    baseRent: 1_200_000,
    hargaSewa: 1_200_000,
    levelFasilitas: 1,
    status: 'kosong',
    namaPenyewa: null,
    tenantName: null,
    satisfaction: 4.0,
    upgrades: {},
    overdueAmount: 0,
    tenantIsPlayer: false,
  });
  for (let i = 1; i <= 6; i++) {
    units.push({
      id: `kos_b${i}`,
      name: `Kamar Kos B${i}`,
      kind: 'kos',
      baseRent: 650_000,
      hargaSewa: 650_000,
      levelFasilitas: 1,
      status: i === 1 ? 'terisi' : i === 3 ? 'calon_penyewa' : i === 5 ? 'rusak' : 'kosong',
      namaPenyewa: i === 1 ? 'Mas Fajar' : i === 3 ? 'Sinta Lestari' : null,
      tenantName: i === 1 ? 'Mas Fajar' : i === 3 ? 'Sinta Lestari' : null,
      satisfaction: i === 1 ? 4.1 : 4.0,
      upgrades: {},
      overdueAmount: 0,
      tenantIsPlayer: false,
    });
  }
  units.push({
    id: 'kontrakan_c',
    name: 'Kontrakan C',
    kind: 'kontrakan',
    baseRent: 1_300_000,
    hargaSewa: 1_300_000,
    levelFasilitas: 1,
    status: 'kosong',
    namaPenyewa: null,
    tenantName: null,
    satisfaction: 4.0,
    upgrades: {},
    overdueAmount: 0,
    tenantIsPlayer: false,
  });
  units.push({
    id: 'kontrakan_d',
    name: 'Kontrakan D',
    kind: 'kontrakan',
    baseRent: 1_300_000,
    hargaSewa: 1_300_000,
    levelFasilitas: 1,
    status: 'calon_penyewa',
    namaPenyewa: 'Bagus Wijaya',
    tenantName: 'Bagus Wijaya',
    satisfaction: 4.0,
    upgrades: {},
    overdueAmount: 0,
    tenantIsPlayer: false,
  });
  return units;
}

export function migrateKosUnits(
  existingUnits: readonly Partial<KosUnit>[] | null | undefined,
): KosUnit[] {
  const defaults = createDefault16Units();
  if (!existingUnits || existingUnits.length === 0) return defaults;

  const byId = new Map<string, Partial<KosUnit>>();
  for (const u of existingUnits) {
    if (u && u.id) byId.set(u.id, u);
  }

  return defaults.map((fallback) => {
    const src = byId.get(fallback.id);
    if (!src) return fallback;
    const upgrades = src.upgrades && typeof src.upgrades === 'object' ? { ...src.upgrades } : {};
    const levelFasilitas = src.levelFasilitas || 1 + Object.values(upgrades).filter(Boolean).length;
    let computedRent = fallback.baseRent;
    for (const k of Object.keys(UPGRADE_CATALOG) as UpgradeId[]) {
      if (upgrades[k]) computedRent += UPGRADE_CATALOG[k].rentBonus;
    }
    return {
      ...fallback,
      ...src,
      name: fallback.name,
      kind: fallback.kind,
      baseRent: fallback.baseRent,
      upgrades,
      levelFasilitas,
      hargaSewa: typeof src.hargaSewa === 'number' && src.hargaSewa > 0 ? src.hargaSewa : computedRent,
      satisfaction: typeof src.satisfaction === 'number' ? src.satisfaction : fallback.satisfaction,
      overdueAmount: typeof src.overdueAmount === 'number' ? src.overdueAmount : 0,
    };
  });
}

export function filterUnitsByTab(
  units: readonly KosUnit[],
  tab: BukuFilterTab,
): KosUnit[] {
  if (tab === 'kos') return units.filter((u) => u.kind === 'kos');
  if (tab === 'kontrakan') return units.filter((u) => u.kind === 'kontrakan');
  return [...units];
}
