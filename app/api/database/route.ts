import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_GAS_WEB_APP_URL,
  INITIAL_APP_SETTINGS,
  INITIAL_DIET_TYPES,
  INITIAL_MENUS,
  INITIAL_PROVIDERS,
  INITIAL_ROOMS,
  INITIAL_USERS,
} from '@/lib/initial-data';
import {
  isValidGasWebAppUrl,
  normalizeDietRecord,
  normalizeMenuRecord,
  normalizeOrderRecord,
  normalizePatientRecord,
  normalizeProviderRecord,
  normalizeRoomRecord,
  normalizeUsersList,
} from '@/lib/data-normalizer';

const DB_FILE_PATH = path.join(process.cwd(), 'global-database.json');
const SETTINGS_FILE_PATH = path.join(process.cwd(), 'global-settings.json');
const GAS_PUSH_TIMEOUT_MS = 25000;
const GAS_PULL_TIMEOUT_MS = 15000;
const GAS_PULL_MIN_INTERVAL_MS = 1000;
const GAS_RETRY_DELAY_MS = 2000;

interface GlobalSyncState {
  serverWriteVersion: number;
  lastGasSyncedVersion: number;
  isGasPushInFlight: boolean;
  isGasPullInFlight: boolean;
  lastGasPullFinishedAt: number;
  lastGasSyncAt: string | null;
  lastGasSyncError: string | null;
  lastGasUrlUsed: string;
  pushPromise: Promise<boolean> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  inMemoryDatabase: any;
  lastLoadedDbMtime: number;
  lastLoadedSettingsMtime: number;
}

const globalForSync = globalThis as typeof globalThis & {
  __siPantaiGiziSyncState?: GlobalSyncState;
};

if (!globalForSync.__siPantaiGiziSyncState) {
  globalForSync.__siPantaiGiziSyncState = {
    serverWriteVersion: 0,
    lastGasSyncedVersion: 0,
    isGasPushInFlight: false,
    isGasPullInFlight: false,
    lastGasPullFinishedAt: 0,
    lastGasSyncAt: null,
    lastGasSyncError: null,
    lastGasUrlUsed: '',
    pushPromise: null,
    retryTimer: null,
    inMemoryDatabase: null,
    lastLoadedDbMtime: 0,
    lastLoadedSettingsMtime: 0,
  };
}

const syncState = globalForSync.__siPantaiGiziSyncState;

const LEGACY_ROOM_IDS = new Set([
  'RM-LT1-BED1',
  'RM-LT1-BED2',
  'RM-LT1-BED3',
  'RM-LT1-BED4',
  'RM-LT2-L-BED1',
  'RM-LT2-L-BED2',
  'RM-LT2-L-BED3',
  'RM-LT2-P-BED1',
  'RM-LT2-P-BED2',
  'RM-LT2-P-BED3',
  'RM-LT2-A-BED1',
  'RM-LT2-A-BED2',
  'RM-LT2-A-BED3',
]);

const LEGACY_ROOM_NAMES = new Set([
  'Ruang Rawat Inap Lt. 1',
  'Ruang Rawat Inap Lt. 2 Laki-laki',
  'Ruang Rawat Inap Lt. 2 Perempuan',
  'Ruang Rawat Inap Lt. 2 Anak-anak',
]);

function getFallbackGasUrl(): string {
  const envGasUrl = (process.env.GAS_WEB_APP_URL || '').trim();
  return isValidGasWebAppUrl(envGasUrl) ? envGasUrl : DEFAULT_GAS_WEB_APP_URL;
}

function resolveActiveGasUrl(explicitUrl?: string, currentDb?: any): string {
  const candidates = [
    explicitUrl,
    currentDb?.settings?.gasWebAppUrl,
    loadStoredSettings()?.gasWebAppUrl,
    process.env.GAS_WEB_APP_URL,
    DEFAULT_GAS_WEB_APP_URL,
  ];
  for (const candidate of candidates) {
    const trimmed = String(candidate || '').trim();
    if (isValidGasWebAppUrl(trimmed)) return trimmed;
  }
  return '';
}

function upgradeRoomsIfLegacy(rawRooms: any[]): any[] {
  const normalized = rawRooms.map(normalizeRoomRecord).filter(Boolean) as any[];
  if (normalized.length === 0) return INITIAL_ROOMS;
  const hasOnlyLegacy = normalized.every(
    (r) => LEGACY_ROOM_IDS.has(r.id) || LEGACY_ROOM_NAMES.has(r.room)
  );
  if (hasOnlyLegacy) return INITIAL_ROOMS;
  const filtered = normalized.filter(
    (r) => !LEGACY_ROOM_IDS.has(r.id) && !LEGACY_ROOM_NAMES.has(r.room)
  );
  return filtered.length > 0 ? filtered : INITIAL_ROOMS;
}

function upgradeMenusIfLegacyDefault(rawMenus: any[]): any[] {
  const normalized = rawMenus.map(normalizeMenuRecord).filter(Boolean) as any[];
  if (normalized.length === 0) return INITIAL_MENUS;
  const isExactLegacyDefault =
    normalized.length === 3 &&
    normalized.some((m) => m.code === 'SARAPAN-25K' && m.pricePerPortion === 25000) &&
    normalized.some((m) => m.code === 'SIANG-47K' && m.pricePerPortion === 47000) &&
    normalized.some((m) => m.code === 'MALAM-47K' && m.pricePerPortion === 47000);
  if (isExactLegacyDefault) return INITIAL_MENUS;
  return normalized;
}

function upgradeSchedulesIfLegacyDefault(rawSchedules: any, menus: any[]): any[] {
  const sarapanMenu = menus.find((m) => m.id === 'MN-SARAPAN' || /sarapan|pagi/i.test(`${m.name} ${m.code}`));
  const siangMenu = menus.find((m) => m.id === 'MN-SIANG' || /siang/i.test(`${m.name} ${m.code}`));
  const malamMenu = menus.find((m) => m.id === 'MN-MALAM' || /malam/i.test(`${m.name} ${m.code}`));

  const base = Array.isArray(rawSchedules) && rawSchedules.length > 0
    ? rawSchedules
    : INITIAL_APP_SETTINGS.defaultSchedules;

  const isLegacyPrices =
    base.some((s: any) => s.id === 'SARAPAN' && Number(s.price) === 25000) &&
    base.some((s: any) => s.id === 'SIANG' && Number(s.price) === 47000);

  return INITIAL_APP_SETTINGS.defaultSchedules.map((def) => {
    const existing = base.find((s: any) => s.id === def.id);
    const matchingMenu =
      def.id === 'SARAPAN' ? sarapanMenu : def.id === 'SIANG' ? siangMenu : malamMenu;
    const resolvedPrice =
      matchingMenu && Number(matchingMenu.pricePerPortion) > 0
        ? Number(matchingMenu.pricePerPortion)
        : isLegacyPrices
        ? def.price
        : existing && Number(existing.price) > 0
        ? Number(existing.price)
        : def.price;
    return {
      ...def,
      ...(existing || {}),
      label: def.label,
      price: resolvedPrice,
    };
  });
}

function getFileMtime(filePath: string): number {
  try {
    if (fs.existsSync(filePath)) {
      return fs.statSync(filePath).mtimeMs;
    }
  } catch {
    // ignore
  }
  return 0;
}

function loadStoredSettings() {
  const fallbackGasUrl = getFallbackGasUrl();
  try {
    if (fs.existsSync(SETTINGS_FILE_PATH)) {
      const data = fs.readFileSync(SETTINGS_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        const storedUrl = String(parsed.gasWebAppUrl || '').trim();
        return {
          ...parsed,
          gasWebAppUrl: isValidGasWebAppUrl(storedUrl) ? storedUrl : fallbackGasUrl,
          autoSyncGas: parsed.autoSyncGas !== false,
        };
      }
    }
  } catch {
    // fallback
  }
  return { gasWebAppUrl: fallbackGasUrl, autoSyncGas: true };
}

function getCleanInitialDatabase() {
  const storedSettings = loadStoredSettings();
  return {
    users: INITIAL_USERS,
    patients: [],
    orders: [],
    rooms: INITIAL_ROOMS,
    dietTypes: INITIAL_DIET_TYPES,
    menus: INITIAL_MENUS,
    providers: INITIAL_PROVIDERS,
    auditLogs: [],
    settings: {
      ...INITIAL_APP_SETTINGS,
      ...(storedSettings || {}),
      gasWebAppUrl: resolveActiveGasUrl(storedSettings?.gasWebAppUrl),
      autoSyncGas: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

function sanitizeSettingsStrings(settings: any, previousSettings?: any) {
  const next = { ...(settings || {}) };
  // Guard string fields that Google Sheets may convert to numbers
  const stringFields = ['headOfPuskesmasNip', 'phone', 'nutritionistPhone', 'providerPhone', 'googleDriveFolderId', 'spreadsheetId'];
  for (const field of stringFields) {
    if (next[field] !== undefined && next[field] !== null) {
      next[field] = String(next[field]).trim();
    }
  }
  // Prevent float-precision truncation on 18-digit NIP coming from Sheets
  const prevNip = String(previousSettings?.headOfPuskesmasNip || '').trim();
  const nextNip = String(next.headOfPuskesmasNip || '').trim();
  if (
    prevNip &&
    nextNip &&
    prevNip.length === nextNip.length &&
    nextNip.endsWith('000') &&
    prevNip.slice(0, 14) === nextNip.slice(0, 14)
  ) {
    next.headOfPuskesmasNip = prevNip;
  }
  return next;
}

function normalizeDatabasePayload(db: any) {
  if (!db || typeof db !== 'object') return getCleanInitialDatabase();
  const menus =
    Array.isArray(db.menus) && db.menus.length > 0
      ? upgradeMenusIfLegacyDefault(db.menus)
      : INITIAL_MENUS;
  const rooms =
    Array.isArray(db.rooms) && db.rooms.length > 0
      ? upgradeRoomsIfLegacy(db.rooms)
      : INITIAL_ROOMS;
  const storedSettings = loadStoredSettings() || {};
  const mergedSettings = {
    ...INITIAL_APP_SETTINGS,
    ...storedSettings,
    ...(db.settings && typeof db.settings === 'object' ? db.settings : {}),
  };
  // Keep settings gasWebAppUrl if storedSettings is newer
  if (
    storedSettings.updatedAt &&
    (!mergedSettings.updatedAt || storedSettings.updatedAt > mergedSettings.updatedAt)
  ) {
    Object.assign(mergedSettings, storedSettings);
  }
  mergedSettings.gasWebAppUrl = resolveActiveGasUrl(mergedSettings.gasWebAppUrl);
  mergedSettings.autoSyncGas = mergedSettings.autoSyncGas !== false;
  mergedSettings.defaultSchedules = upgradeSchedulesIfLegacyDefault(
    mergedSettings.defaultSchedules,
    menus
  );

  return {
    ...db,
    users: normalizeUsersList(db.users),
    patients: Array.isArray(db.patients)
      ? db.patients.map(normalizePatientRecord).filter(Boolean)
      : [],
    orders: Array.isArray(db.orders)
      ? db.orders.map(normalizeOrderRecord).filter(Boolean)
      : [],
    menus,
    rooms,
    dietTypes:
      Array.isArray(db.dietTypes) && db.dietTypes.length > 0
        ? db.dietTypes.map(normalizeDietRecord).filter(Boolean)
        : INITIAL_DIET_TYPES,
    providers:
      Array.isArray(db.providers) && db.providers.length > 0
        ? db.providers.map(normalizeProviderRecord).filter(Boolean)
        : INITIAL_PROVIDERS,
    auditLogs: Array.isArray(db.auditLogs) ? db.auditLogs : [],
    settings: sanitizeSettingsStrings(mergedSettings, storedSettings),
  };
}

function computeContentSignature(db: any): string {
  const stripUpdatedAt = (arr: any[]) =>
    (Array.isArray(arr) ? arr : []).map((item) => {
      if (!item || typeof item !== 'object') return item;
      const copy: Record<string, any> = {};
      for (const key of Object.keys(item).sort()) {
        if (key === 'updatedAt') continue;
        copy[key] = item[key];
      }
      return copy;
    });

  const cleanSettings: Record<string, any> = {};
  if (db?.settings && typeof db.settings === 'object') {
    for (const key of Object.keys(db.settings).sort()) {
      if (key === 'updatedAt' || key === 'lastGasSyncAt') continue;
      cleanSettings[key] = db.settings[key];
    }
  }

  return JSON.stringify({
    users: stripUpdatedAt(db?.users),
    patients: stripUpdatedAt(db?.patients),
    orders: stripUpdatedAt(db?.orders),
    menus: stripUpdatedAt(db?.menus),
    rooms: stripUpdatedAt(db?.rooms),
    dietTypes: stripUpdatedAt(db?.dietTypes),
    providers: stripUpdatedAt(db?.providers),
    auditLogs: stripUpdatedAt(db?.auditLogs),
    settings: cleanSettings,
  });
}

function loadStoredDatabase() {
  const currentDbMtime = getFileMtime(DB_FILE_PATH);
  const currentSettingsMtime = getFileMtime(SETTINGS_FILE_PATH);

  if (
    syncState.inMemoryDatabase &&
    currentDbMtime === syncState.lastLoadedDbMtime &&
    currentSettingsMtime === syncState.lastLoadedSettingsMtime
  ) {
    return syncState.inMemoryDatabase;
  }

  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const data = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        syncState.inMemoryDatabase = normalizeDatabasePayload(parsed);
        syncState.lastLoadedDbMtime = currentDbMtime;
        syncState.lastLoadedSettingsMtime = currentSettingsMtime;
        return syncState.inMemoryDatabase;
      }
    }
  } catch {
    // fallback
  }

  const initial = getCleanInitialDatabase();
  saveStoredDatabase(initial);
  return initial;
}

function saveStoredDatabase(db: any) {
  const normalized = normalizeDatabasePayload(db);
  syncState.inMemoryDatabase = normalized;
  try {
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(normalized, null, 2), 'utf-8');
    syncState.lastLoadedDbMtime = getFileMtime(DB_FILE_PATH);
  } catch {
    // write error fallback
  }
  try {
    if (normalized.settings) {
      fs.writeFileSync(SETTINGS_FILE_PATH, JSON.stringify(normalized.settings, null, 2), 'utf-8');
      syncState.lastLoadedSettingsMtime = getFileMtime(SETTINGS_FILE_PATH);
    }
  } catch {
    // ignore
  }
  return normalized;
}

function mergeGasDatabase(currentDb: any, gasDb: any, activeGasUrl: string) {
  const normalizedUsers = Array.isArray(gasDb.users)
    ? normalizeUsersList(gasDb.users)
    : normalizeUsersList(currentDb.users);

  const normalizedPatients = Array.isArray(gasDb.patients)
    ? gasDb.patients.map(normalizePatientRecord).filter(Boolean)
    : currentDb.patients;

  const normalizedOrders = Array.isArray(gasDb.orders)
    ? gasDb.orders.map(normalizeOrderRecord).filter(Boolean)
    : currentDb.orders;

  const normalizedMenus =
    Array.isArray(gasDb.menus) && gasDb.menus.length > 0
      ? upgradeMenusIfLegacyDefault(gasDb.menus)
      : currentDb.menus;

  const normalizedRooms =
    Array.isArray(gasDb.rooms) && gasDb.rooms.length > 0
      ? upgradeRoomsIfLegacy(gasDb.rooms)
      : currentDb.rooms;

  const normalizedDietTypes =
    Array.isArray(gasDb.dietTypes) && gasDb.dietTypes.length > 0
      ? gasDb.dietTypes.map(normalizeDietRecord).filter(Boolean)
      : currentDb.dietTypes;

  const normalizedProviders =
    Array.isArray(gasDb.providers) && gasDb.providers.length > 0
      ? gasDb.providers.map(normalizeProviderRecord).filter(Boolean)
      : currentDb.providers;

  const gasSettings = gasDb.settings && typeof gasDb.settings === 'object' ? gasDb.settings : {};
  const mergedSettings = sanitizeSettingsStrings(
    {
      ...currentDb.settings,
      ...gasSettings,
      gasWebAppUrl: resolveActiveGasUrl(activeGasUrl || gasSettings.gasWebAppUrl, currentDb),
      autoSyncGas: true,
      lastGasSyncAt: currentDb.settings?.lastGasSyncAt || new Date().toISOString(),
    },
    currentDb.settings
  );

  return {
    ...currentDb,
    users: normalizedUsers,
    patients: normalizedPatients,
    orders: normalizedOrders,
    menus: normalizedMenus.length > 0 ? normalizedMenus : INITIAL_MENUS,
    rooms: normalizedRooms.length > 0 ? normalizedRooms : INITIAL_ROOMS,
    dietTypes: normalizedDietTypes.length > 0 ? normalizedDietTypes : INITIAL_DIET_TYPES,
    providers: normalizedProviders.length > 0 ? normalizedProviders : INITIAL_PROVIDERS,
    auditLogs:
      Array.isArray(gasDb.auditLogs) && gasDb.auditLogs.length > 0
        ? gasDb.auditLogs
        : currentDb.auditLogs,
    settings: mergedSettings,
  };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Trigger forward sync to Google Apps Script Web App
 */
async function forwardSyncToGas(gasWebAppUrl: string, database: any): Promise<{ ok: boolean; data?: any; error?: string }> {
  if (!isValidGasWebAppUrl(gasWebAppUrl)) {
    return { ok: false, error: 'URL Web App Google Apps Script belum valid.' };
  }

  try {
    const payload = {
      users: database.users || [],
      patients: database.patients || [],
      orders: database.orders || [],
      menus: database.menus || [],
      rooms: database.rooms || [],
      dietTypes: database.dietTypes || [],
      providers: database.providers || [],
      auditLogs: (database.auditLogs || []).slice(-100),
      settings: database.settings || {},
    };

    const response = await fetchWithTimeout(
      gasWebAppUrl.trim(),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'syncAll',
          payload,
        }),
        redirect: 'follow',
        cache: 'no-store',
      },
      GAS_PUSH_TIMEOUT_MS
    );

    const text = await response.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        ok: false,
        error: 'Respons GAS bukan JSON yang valid. Pastikan deployment Web App diset "Anyone".',
      };
    }

    if (response.ok && parsed?.status === 'SUCCESS') {
      return { ok: true, data: parsed };
    }

    return {
      ok: false,
      data: parsed,
      error: parsed?.message || parsed?.error || `GAS mengembalikan status gagal (${response.status}).`,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.name === 'AbortError'
        ? 'Koneksi penyimpanan ke Google Sheets melebihi batas waktu (timeout). Akan dicoba ulang otomatis.'
        : err?.message || 'Gagal menghubungi Google Apps Script Web App.',
    };
  }
}

function scheduleGasPushRetry(gasWebAppUrl: string) {
  if (syncState.retryTimer) return;
  syncState.retryTimer = setTimeout(() => {
    syncState.retryTimer = null;
    if (syncState.serverWriteVersion > syncState.lastGasSyncedVersion) {
      flushGasPushQueue(gasWebAppUrl).catch(() => {
        // retry scheduled inside flushGasPushQueue
      });
    }
  }, GAS_RETRY_DELAY_MS);
}

/**
 * Single-flight serialized push queue: guarantees every local write version reaches GAS
 * in exact order without concurrent overwrites or dropped edits.
 */
function flushGasPushQueue(gasWebAppUrl?: string): Promise<boolean> {
  const activeUrl = resolveActiveGasUrl(gasWebAppUrl, loadStoredDatabase());
  if (!isValidGasWebAppUrl(activeUrl)) {
    syncState.lastGasSyncError = 'URL Web App Google Apps Script belum valid.';
    return Promise.resolve(false);
  }
  syncState.lastGasUrlUsed = activeUrl;

  if (syncState.pushPromise) {
    return syncState.pushPromise;
  }

  syncState.pushPromise = (async () => {
    syncState.isGasPushInFlight = true;
    let allSucceeded = true;

    try {
      while (syncState.lastGasSyncedVersion < syncState.serverWriteVersion) {
        const targetVersion = syncState.serverWriteVersion;
        const latestDb = loadStoredDatabase();
        const urlForAttempt = resolveActiveGasUrl(activeUrl, latestDb);
        const result = await forwardSyncToGas(urlForAttempt, latestDb);

        if (result.ok) {
          const nowIso = new Date().toISOString();
          syncState.lastGasSyncedVersion = targetVersion;
          syncState.lastGasSyncAt = nowIso;
          syncState.lastGasSyncError = null;
          if (syncState.inMemoryDatabase?.settings) {
            syncState.inMemoryDatabase.settings.lastGasSyncAt = nowIso;
            try {
              fs.writeFileSync(DB_FILE_PATH, JSON.stringify(syncState.inMemoryDatabase, null, 2), 'utf-8');
              syncState.lastLoadedDbMtime = getFileMtime(DB_FILE_PATH);
              fs.writeFileSync(SETTINGS_FILE_PATH, JSON.stringify(syncState.inMemoryDatabase.settings, null, 2), 'utf-8');
              syncState.lastLoadedSettingsMtime = getFileMtime(SETTINGS_FILE_PATH);
            } catch {
              // ignore disk metadata update error
            }
          }
          allSucceeded = true;
        } else {
          syncState.lastGasSyncError = result.error || 'Gagal menyimpan ke Google Sheets.';
          allSucceeded = false;
          scheduleGasPushRetry(urlForAttempt);
          break;
        }
      }
      return allSucceeded;
    } finally {
      syncState.isGasPushInFlight = false;
      syncState.pushPromise = null;
    }
  })();

  return syncState.pushPromise;
}

/**
 * Tarik data database dari Google Spreadsheet melalui Google Apps Script Web App
 */
async function pullDatabaseFromGas(gasWebAppUrl: string) {
  if (!isValidGasWebAppUrl(gasWebAppUrl)) {
    throw new Error('URL Web App Google Apps Script belum valid.');
  }

  const cleanUrl = gasWebAppUrl.trim();
  const separator = cleanUrl.includes('?') ? '&' : '?';
  const response = await fetchWithTimeout(
    `${cleanUrl}${separator}action=getDatabase&_t=${Date.now()}`,
    {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    },
    GAS_PULL_TIMEOUT_MS
  );

  const text = await response.text();
  let resJson: any = null;
  try {
    resJson = JSON.parse(text);
  } catch {
    throw new Error('Respons dari Google Apps Script bukan format JSON yang valid. Pastikan deployment diset "Anyone".');
  }

  if (resJson && resJson.status === 'SUCCESS' && resJson.database) {
    return resJson.database;
  }
  throw new Error(resJson?.message || resJson?.error || 'Gagal menarik data dari Google Apps Script.');
}

/**
 * Single-flight pull & merge from GAS with stale-write protection.
 */
async function pullAndMergeFromGas(gasUrl: string, force = false): Promise<{ updated: boolean; db: any; error?: string }> {
  const currentDb = loadStoredDatabase();
  if (!isValidGasWebAppUrl(gasUrl)) {
    return { updated: false, db: currentDb, error: 'URL GAS belum valid.' };
  }
  // Never pull older GAS state while a local write is pending or in-flight
  if (syncState.isGasPushInFlight || syncState.serverWriteVersion > syncState.lastGasSyncedVersion) {
    return { updated: false, db: currentDb };
  }
  if (syncState.isGasPullInFlight) {
    return { updated: false, db: currentDb };
  }
  if (!force && Date.now() - syncState.lastGasPullFinishedAt < GAS_PULL_MIN_INTERVAL_MS) {
    return { updated: false, db: currentDb };
  }

  syncState.isGasPullInFlight = true;
  const versionAtStart = syncState.serverWriteVersion;

  try {
    const gasDb = await pullDatabaseFromGas(gasUrl);
    syncState.lastGasPullFinishedAt = Date.now();

    // Discard stale pull if a local save occurred while the fetch was in flight
    if (
      syncState.isGasPushInFlight ||
      syncState.serverWriteVersion !== versionAtStart ||
      syncState.serverWriteVersion > syncState.lastGasSyncedVersion
    ) {
      return { updated: false, db: loadStoredDatabase() };
    }

    const latestDb = loadStoredDatabase();
    const mergedCandidate = mergeGasDatabase(latestDb, gasDb, gasUrl);
    const beforeSig = computeContentSignature(latestDb);
    const afterSig = computeContentSignature(mergedCandidate);
    const nowIso = new Date().toISOString();
    syncState.lastGasSyncAt = nowIso;
    syncState.lastGasSyncError = null;

    if (beforeSig !== afterSig) {
      mergedCandidate.settings = {
        ...mergedCandidate.settings,
        lastGasSyncAt: nowIso,
      };
      mergedCandidate.updatedAt = nowIso;
      const saved = saveStoredDatabase(mergedCandidate);
      return { updated: true, db: saved };
    }

    return { updated: false, db: latestDb };
  } catch (err: any) {
    syncState.lastGasPullFinishedAt = Date.now();
    syncState.lastGasSyncError = err?.message || 'Gagal menarik data dari Google Apps Script.';
    return { updated: false, db: loadStoredDatabase(), error: syncState.lastGasSyncError || undefined };
  } finally {
    syncState.isGasPullInFlight = false;
  }
}

function buildSyncMeta(gasUrl: string) {
  const pendingGasSync = syncState.serverWriteVersion > syncState.lastGasSyncedVersion;
  return {
    serverWriteVersion: syncState.serverWriteVersion,
    lastGasSyncedVersion: syncState.lastGasSyncedVersion,
    pendingGasSync,
    isGasSyncing: syncState.isGasPushInFlight || syncState.isGasPullInFlight,
    lastGasSyncAt: syncState.lastGasSyncAt,
    lastGasSyncError: syncState.lastGasSyncError,
    gasConnected: isValidGasWebAppUrl(gasUrl),
    gasWebAppUrl: gasUrl,
  };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const syncWithGas = searchParams.get('sync') === 'true';

    let currentDb = loadStoredDatabase();
    const gasUrl = resolveActiveGasUrl(undefined, currentDb);
    let source = 'SERVER_GLOBAL_PERSISTENT';

    if (isValidGasWebAppUrl(gasUrl)) {
      if (syncState.serverWriteVersion > syncState.lastGasSyncedVersion && !syncState.isGasPushInFlight) {
        // Ensure pending local writes are flushed to GAS automatically
        flushGasPushQueue(gasUrl).catch(() => {});
      }

      if (syncWithGas) {
        if (syncState.serverWriteVersion > syncState.lastGasSyncedVersion) {
          await flushGasPushQueue(gasUrl);
          currentDb = loadStoredDatabase();
        } else {
          const pullRes = await pullAndMergeFromGas(gasUrl, true);
          currentDb = pullRes.db;
          if (!pullRes.error) {
            source = 'GOOGLE_SPREADSHEET_LIVE';
          }
        }
      } else {
        // 1-second global refresh: respond immediately from global store and refresh from GAS in single-flight background
        if (
          !syncState.isGasPullInFlight &&
          !syncState.isGasPushInFlight &&
          syncState.serverWriteVersion === syncState.lastGasSyncedVersion &&
          Date.now() - syncState.lastGasPullFinishedAt >= GAS_PULL_MIN_INTERVAL_MS
        ) {
          pullAndMergeFromGas(gasUrl, false).catch(() => {});
        }
      }
    }

    return NextResponse.json({
      success: true,
      database: currentDb,
      source,
      syncMeta: buildSyncMeta(gasUrl),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || 'Gagal memuat database global' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, message: 'Payload tidak valid' }, { status: 400 });
    }

    const currentDb = loadStoredDatabase();
    const gasUrl = resolveActiveGasUrl(body.gasWebAppUrl, currentDb);

    // Aksi khusus: Tarik data langsung dari Google Sheets
    if (body.action === 'pullFromGas') {
      if (!isValidGasWebAppUrl(gasUrl)) {
        return NextResponse.json(
          {
            success: false,
            message: 'URL Web App GAS belum dikonfigurasi atau formatnya tidak valid (harus https://script.google.com/macros/s/...).',
          },
          { status: 400 }
        );
      }

      // Flush any unsaved local writes before pulling so data is never lost
      if (syncState.serverWriteVersion > syncState.lastGasSyncedVersion) {
        await flushGasPushQueue(gasUrl);
      }

      try {
        const gasDb = await pullDatabaseFromGas(gasUrl);
        const mergedDb = saveStoredDatabase({
          ...mergeGasDatabase(loadStoredDatabase(), gasDb, gasUrl),
          updatedAt: new Date().toISOString(),
        });
        syncState.lastGasSyncAt = new Date().toISOString();
        syncState.lastGasSyncError = null;
        syncState.lastGasPullFinishedAt = Date.now();

        return NextResponse.json({
          success: true,
          message: `Berhasil menarik ${mergedDb.users.length} akun pengguna, ${mergedDb.patients.length} pasien, dan ${mergedDb.orders.length} transaksi langsung dari Google Spreadsheet!`,
          database: mergedDb,
          syncMeta: buildSyncMeta(gasUrl),
        });
      } catch (err: any) {
        syncState.lastGasSyncError = err?.message || 'Gagal menarik data dari Google Sheets.';
        return NextResponse.json(
          {
            success: false,
            message: syncState.lastGasSyncError,
            syncMeta: buildSyncMeta(gasUrl),
          },
          { status: 500 }
        );
      }
    }

    // Aksi khusus: Paksa push seluruh database ke GAS sekarang
    if (body.action === 'forceSyncToGas') {
      if (!isValidGasWebAppUrl(gasUrl)) {
        return NextResponse.json(
          { success: false, message: 'URL Web App GAS belum valid.', syncMeta: buildSyncMeta(gasUrl) },
          { status: 400 }
        );
      }
      syncState.serverWriteVersion += 1;
      const synced = await flushGasPushQueue(gasUrl);
      return NextResponse.json({
        success: synced,
        message: synced
          ? 'Seluruh database berhasil disinkronkan ke Google Spreadsheet.'
          : syncState.lastGasSyncError || 'Gagal menyinkronkan ke Google Spreadsheet.',
        database: loadStoredDatabase(),
        syncMeta: buildSyncMeta(gasUrl),
      });
    }

    // Update database menyeluruh (simpan ke memory + disk global + antrean GAS wajib)
    const incomingDb = body.database || body;
    const nowIso = new Date().toISOString();
    const mergedSettings =
      incomingDb.settings !== undefined
        ? sanitizeSettingsStrings(
            {
              ...currentDb.settings,
              ...incomingDb.settings,
              gasWebAppUrl: resolveActiveGasUrl(incomingDb.settings?.gasWebAppUrl || gasUrl, currentDb),
              autoSyncGas: true,
            },
            currentDb.settings
          )
        : currentDb.settings;

    const updatedDb = saveStoredDatabase({
      ...currentDb,
      users: incomingDb.users !== undefined ? normalizeUsersList(incomingDb.users) : currentDb.users,
      patients: incomingDb.patients !== undefined ? incomingDb.patients : currentDb.patients,
      orders: incomingDb.orders !== undefined ? incomingDb.orders : currentDb.orders,
      rooms: incomingDb.rooms !== undefined ? incomingDb.rooms : currentDb.rooms,
      dietTypes: incomingDb.dietTypes !== undefined ? incomingDb.dietTypes : currentDb.dietTypes,
      menus: incomingDb.menus !== undefined ? incomingDb.menus : currentDb.menus,
      providers: incomingDb.providers !== undefined ? incomingDb.providers : currentDb.providers,
      auditLogs: incomingDb.auditLogs !== undefined ? incomingDb.auditLogs : currentDb.auditLogs,
      settings: mergedSettings,
      updatedAt: nowIso,
    });

    // Tandai ada perubahan baru yang WAJIB tersimpan di Google Spreadsheet
    syncState.serverWriteVersion += 1;
    const shouldSyncToGas = isValidGasWebAppUrl(gasUrl) && body.syncWithGas !== false;
    let gasSynced = false;

    if (shouldSyncToGas) {
      gasSynced = await flushGasPushQueue(gasUrl);
    }

    const latestDb = loadStoredDatabase();
    return NextResponse.json({
      success: true,
      gasSynced,
      pendingGasSync: syncState.serverWriteVersion > syncState.lastGasSyncedVersion,
      gasSyncError: syncState.lastGasSyncError,
      writeVersion: syncState.serverWriteVersion,
      message: gasSynced
        ? 'Database berhasil disimpan permanen & tersinkronisasi ke Google Spreadsheet.'
        : shouldSyncToGas
        ? 'Data tersimpan di server global dan sedang menunggu sinkronisasi ulang otomatis ke Google Spreadsheet.'
        : 'Database berhasil disimpan permanen di server global.',
      updatedAt: latestDb.updatedAt,
      database: latestDb,
      syncMeta: buildSyncMeta(gasUrl),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || 'Gagal menyimpan database global' },
      { status: 500 }
    );
  }
}
