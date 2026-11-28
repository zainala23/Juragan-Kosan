import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUnitUpgrade,
  calculateKosRating,
  calculateTotalDailyIncome,
  calculateUnitDailyRent,
  canJoinCoopRoom,
  computeProximityVolume,
  createDefault16Units,
  DAY_DURATION_MS,
  filterUnitsByTab,
  formatPlayerRoleLabel,
  formatTeammateStatus,
  generateRoomCode,
  getBikeMoveMultiplier,
  getPublicJoinableRooms,
  getRepairSpeedMultiplier,
  getRoleMoveMultiplier,
  getRoleUpgradeCost,
  INITIAL_KAS_BERSAMA,
  isFirstSortedPlayerHost,
  isPingActive,
  isPlayerActive,
  isValidFirebaseUrl,
  MAX_COOP_PLAYERS,
  migrateKosUnits,
  normalizeRoomCode,
  PLAYER_RADIUS,
  processDayTransition,
  resolveCircleAABBCollision,
  stepPlayerPhysics,
  type AABB,
  type KosUnit,
  type PlayerKinematics,
} from './kosanLogic';

test('resolveCircleAABBCollision pushes player outside building walls', () => {
  const walls: AABB[] = [{ minX: -5, maxX: 5, minZ: -14, maxZ: -8 }];
  const res = resolveCircleAABBCollision(0, -8.1, PLAYER_RADIUS, walls);
  assert.ok(res.z >= -8 + PLAYER_RADIUS - 1e-6, `expected z outside wall, got ${res.z}`);
});

test('resolveCircleAABBCollision clamps player inside 3x expanded world perimeter', () => {
  const res = resolveCircleAABBCollision(250, -250, PLAYER_RADIUS, []);
  assert.ok(res.x <= 96 - PLAYER_RADIUS + 1e-6);
  assert.ok(res.z >= -75 + PLAYER_RADIUS - 1e-6);
  // Player can move freely past the old (-32..32, -25..25) boundary
  const mid = resolveCircleAABBCollision(55, 42, PLAYER_RADIUS, []);
  assert.equal(mid.x, 55);
  assert.equal(mid.z, 42);
});

test('computeProximityVolume obeys <5 full, 5..20 falloff, >=20 silent', () => {
  assert.equal(computeProximityVolume(0), 1);
  assert.equal(computeProximityVolume(4.9), 1);
  assert.equal(computeProximityVolume(5), 1);
  const mid = computeProximityVolume(12.5);
  assert.ok(Math.abs(mid - 0.5) < 1e-6, `expected 0.5 at 12.5u, got ${mid}`);
  assert.equal(computeProximityVolume(20), 0);
  assert.equal(computeProximityVolume(35), 0);
});

test('isPlayerActive expires players inactive for > 15 seconds', () => {
  const now = 1_000_000;
  assert.equal(isPlayerActive(now - 5000, now), true);
  assert.equal(isPlayerActive(now - 15000, now), true);
  assert.equal(isPlayerActive(now - 15001, now), false);
});

test('isValidFirebaseUrl rejects placeholder and accepts valid RTDB URLs', () => {
  assert.equal(isValidFirebaseUrl('[TEMPEL_URL_FIREBASE_KAMU_DI_SINI]'), false);
  assert.equal(isValidFirebaseUrl(''), false);
  assert.equal(isValidFirebaseUrl('https://kosan-3d-default-rtdb.firebaseio.com'), true);
  assert.equal(
    isValidFirebaseUrl('https://kosan-3d-default-rtdb.asia-southeast1.firebasedatabase.app/'),
    true,
  );
});

test('stepPlayerPhysics handles walk, sprint, jump, and landing', () => {
  let state: PlayerKinematics = {
    x: 0,
    y: 0,
    z: 1.5,
    vy: 0,
    rotY: 0,
    grounded: true,
    coyoteTimer: 0.1,
    jumpBufferTimer: 0,
  };

  // Walk forward
  state = stepPlayerPhysics(
    state,
    { forward: 1, right: 0, sprint: false, jumpJustPressed: false, jumpHeld: false, cameraYaw: 0 },
    0.05,
    [],
  );
  assert.ok(state.z < 1.5, 'player should move forward (-Z) when cameraYaw is 0');

  // Jump
  state = stepPlayerPhysics(
    state,
    { forward: 0, right: 0, sprint: false, jumpJustPressed: true, jumpHeld: true, cameraYaw: 0 },
    0.016,
    [],
  );
  assert.ok(state.y > 0 && state.grounded === false, 'player should be airborne after jump');
});

test('calculateUnitDailyRent and applyUnitUpgrade handle juragan 15% discount and rent boost', () => {
  const baseUnit: KosUnit = {
    id: 'kos_01',
    name: 'Kamar 01',
    kind: 'kos',
    baseRent: 150000,
    status: 'terisi',
    tenantName: 'Mas Joko',
    satisfaction: 3.8,
    upgrades: {},
    overdueAmount: 0,
  };
  assert.equal(calculateUnitDailyRent(baseUnit), 150000);

  const denied = applyUnitUpgrade(50000, baseUnit, 'ac', 'penjaga');
  assert.equal(denied.ok, false);

  const juraganDiscountCost = getRoleUpgradeCost(220000, 'juragan');
  assert.equal(juraganDiscountCost, 187000);

  const upgraded = applyUnitUpgrade(400000, baseUnit, 'ac', 'juragan');
  assert.equal(upgraded.ok, true);
  assert.equal(upgraded.cost, 187000);
  assert.equal(upgraded.kas, 213000);
  assert.equal(upgraded.unit.levelFasilitas, 2);
  assert.equal(calculateUnitDailyRent(upgraded.unit), 215000);
  assert.equal(calculateTotalDailyIncome([upgraded.unit]), 215000);
});

test('calculateKosRating penalizes dirty/damaged rooms and active maintenance tasks', () => {
  const cleanUnit: KosUnit = {
    id: 'kos_01',
    name: 'Kamar 01',
    kind: 'kos',
    baseRent: 150000,
    status: 'terisi',
    tenantName: 'Rina',
    satisfaction: 4.4,
    upgrades: { wifi: true },
    overdueAmount: 0,
  };
  const ratingClean = calculateKosRating([cleanUnit], []);
  const ratingWithTask = calculateKosRating(
    [{ ...cleanUnit, status: 'rusak' }],
    [{ id: 't1', type: 'sampah', label: 'Sampah Lorong', x: 0, z: -9, penalty: 0.3 }],
  );
  assert.ok(ratingClean > ratingWithTask, 'damaged room & task must reduce kos rating');
  assert.ok(ratingWithTask >= 1 && ratingClean <= 5);
});

test('processDayTransition collects rent on time or marks menunggak', () => {
  const units: KosUnit[] = [
    {
      id: 'kos_01',
      name: 'Kamar 01',
      kind: 'kos',
      baseRent: 150000,
      status: 'terisi',
      tenantName: 'Ani',
      satisfaction: 4,
      upgrades: {},
      overdueAmount: 0,
    },
    {
      id: 'kos_02',
      name: 'Kamar 02',
      kind: 'kos',
      baseRent: 150000,
      status: 'terisi',
      tenantName: 'Bima',
      satisfaction: 4,
      upgrades: {},
      overdueAmount: 0,
    },
  ];
  let call = 0;
  const fixedRng = () => (call++ === 0 ? 0.9 : 0.1);
  const res = processDayTransition(100000, units, fixedRng);
  assert.equal(res.collected, 150000);
  assert.equal(res.kas, 250000);
  assert.equal(res.overdueCount, 1);
  assert.equal(res.units[1].status, 'menunggak');
  assert.equal(res.units[1].overdueAmount, 150000);
});

test('Co-op role perks, host election, label formatting, and ping timing work accurately', () => {
  assert.equal(DAY_DURATION_MS, 90_000);
  assert.equal(INITIAL_KAS_BERSAMA, 5_000_000);
  assert.equal(getRoleMoveMultiplier('penjaga'), 1.2);
  assert.equal(getRoleMoveMultiplier('juragan'), 1.0);
  assert.equal(getRepairSpeedMultiplier('juragan', false), 1);
  assert.equal(getRepairSpeedMultiplier('juragan', true), 2);
  assert.equal(getRepairSpeedMultiplier('penjaga', false), 2);
  assert.equal(getRepairSpeedMultiplier('penjaga', true), 4);
  assert.equal(formatPlayerRoleLabel('Budi', 'juragan'), '[Juragan] Budi');
  assert.equal(formatPlayerRoleLabel('Andi', 'penjaga'), '[Penjaga] Andi');
  assert.equal(isFirstSortedPlayerHost('warga_aaa', ['warga_bbb', 'warga_ccc']), true);
  assert.equal(isFirstSortedPlayerHost('warga_bbb', ['warga_aaa', 'warga_ccc']), false);
  const now = 5_000_000;
  assert.equal(isPingActive({ x: 0, y: 0, z: 0, pesan: 'Tolong', waktu: now - 10_000 }, now), true);
  assert.equal(isPingActive({ x: 0, y: 0, z: 0, pesan: 'Tolong', waktu: now - 16_000 }, now), false);
});

test('2-player Co-op room capacity, 5-digit codes, public room filter, and teammate status work accurately', () => {
  assert.equal(MAX_COOP_PLAYERS, 2);
  const code = generateRoomCode(() => 0.5);
  assert.equal(code.length, 5);
  assert.match(code, /^\d{5}$/);
  assert.equal(normalizeRoomCode(' kos88! '), 'KOS88');

  const now = 2_000_000;
  // 1 active player -> 2nd player can join
  const joinOne = canJoinCoopRoom(
    { p1: { id: 'p1', name: 'Budi', role: 'juragan', lastSeen: now - 2000 } },
    'p2',
    now,
  );
  assert.equal(joinOne.ok, true);
  assert.equal(joinOne.activeCount, 1);

  // 2 active players -> 3rd player blocked with exact message
  const joinFull = canJoinCoopRoom(
    {
      p1: { id: 'p1', name: 'Budi', role: 'juragan', lastSeen: now - 1000 },
      p2: { id: 'p2', name: 'Andi', role: 'penjaga', lastSeen: now - 3000 },
    },
    'p3',
    now,
  );
  assert.equal(joinFull.ok, false);
  assert.equal(joinFull.reason, 'Room sudah penuh (Maksimal 2 Pemain)');

  // Stale (>15s) player does not block 2nd player
  const joinStale = canJoinCoopRoom(
    {
      p1: { id: 'p1', name: 'Budi', lastSeen: now - 1000 },
      pOld: { id: 'pOld', name: 'Ghost', lastSeen: now - 20_000 },
    },
    'p2',
    now,
  );
  assert.equal(joinStale.ok, true);

  // Public joinable rooms list only includes public rooms with 1 active player
  const rooms = getPublicJoinableRooms(
    {
      KOS88: {
        meta: { isPublic: true, maxPlayers: 2, createdAt: 100 },
        players: { p1: { id: 'p1', name: 'Budi', role: 'juragan', lastSeen: now - 1000 } },
      },
      FULL1: {
        meta: { isPublic: true, maxPlayers: 2, createdAt: 200 },
        players: {
          a: { id: 'a', name: 'A', lastSeen: now - 1000 },
          b: { id: 'b', name: 'B', lastSeen: now - 1000 },
        },
      },
      PRIV1: {
        meta: { isPublic: false, maxPlayers: 2, createdAt: 300 },
        players: { x: { id: 'x', name: 'X', lastSeen: now - 1000 } },
      },
    },
    now,
  );
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].roomId, 'KOS88');
  assert.equal(rooms[0].hostName, 'Budi');
  assert.equal(rooms[0].playerCount, 1);

  assert.deepEqual(formatTeammateStatus([], 'kos88'), {
    connected: false,
    text: 'Menunggu rekan bergabung... Kode Room: KOS88',
  });
  assert.deepEqual(formatTeammateStatus([{ name: 'Andi', role: 'penjaga' }], 'KOS88'), {
    connected: true,
    text: 'Rekan: Andi [Penjaga Kos] - Online',
  });
  assert.equal(getBikeMoveMultiplier(false), 1.0);
  assert.equal(getBikeMoveMultiplier(true), 2.0);
});

test('createDefault16Units, migrateKosUnits (8 -> 16), and filterUnitsByTab behave accurately', () => {
  const defaults = createDefault16Units();
  assert.equal(defaults.length, 16);
  assert.equal(defaults[0].name, 'Kamar Kos A1');
  assert.equal(defaults[0].baseRent, 600_000);
  assert.equal(defaults[5].name, 'Kamar Kos A6');
  assert.equal(defaults[6].name, 'Kontrakan A');
  assert.equal(defaults[6].baseRent, 1_200_000);
  assert.equal(defaults[7].name, 'Kontrakan B');
  assert.equal(defaults[7].baseRent, 1_200_000);
  assert.equal(defaults[8].name, 'Kamar Kos B1');
  assert.equal(defaults[8].baseRent, 650_000);
  assert.equal(defaults[13].name, 'Kamar Kos B6');
  assert.equal(defaults[13].baseRent, 650_000);
  assert.equal(defaults[14].name, 'Kontrakan C');
  assert.equal(defaults[14].baseRent, 1_300_000);
  assert.equal(defaults[15].name, 'Kontrakan D');
  assert.equal(defaults[15].baseRent, 1_300_000);

  // Migrate legacy 8-unit save (preserving old tenant/upgrades + appending units 9..16)
  const legacy8: Partial<KosUnit>[] = [
    { id: 'kos_01', status: 'terisi', namaPenyewa: 'Mas Legacy', upgrades: { ac: true }, hargaSewa: 665_000 },
    { id: 'kos_02', status: 'kosong', namaPenyewa: null, upgrades: {} },
    { id: 'kos_03', status: 'terisi', namaPenyewa: 'Mbak Lama', upgrades: {} },
    { id: 'kos_04', status: 'kosong', namaPenyewa: null, upgrades: {} },
    { id: 'kos_05', status: 'kosong', namaPenyewa: null, upgrades: {} },
    { id: 'kos_06', status: 'kosong', namaPenyewa: null, upgrades: {} },
    { id: 'kontrakan_a', status: 'terisi', namaPenyewa: 'Pak Legacy', upgrades: {} },
    { id: 'kontrakan_b', status: 'menunggak', namaPenyewa: 'Bu Ani', overdueAmount: 1_200_000 },
  ];
  const migrated = migrateKosUnits(legacy8);
  assert.equal(migrated.length, 16);
  assert.equal(migrated[0].namaPenyewa, 'Mas Legacy');
  assert.equal(migrated[0].upgrades?.ac, true);
  assert.equal(migrated[7].status, 'menunggak');
  assert.equal(migrated[8].id, 'kos_b1');
  assert.equal(migrated[8].baseRent, 650_000);
  assert.equal(migrated[14].id, 'kontrakan_c');
  assert.equal(migrated[15].id, 'kontrakan_d');

  // Filter tabs
  assert.equal(filterUnitsByTab(migrated, 'all').length, 16);
  assert.equal(filterUnitsByTab(migrated, 'kos').length, 12);
  assert.equal(filterUnitsByTab(migrated, 'kontrakan').length, 4);
});


