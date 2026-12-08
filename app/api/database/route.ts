import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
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

// In-memory cache
let inMemoryDatabase: any = null;

function loadStoredSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE_PATH)) {
      const data = fs.readFileSync(SETTINGS_FILE_PATH, 'utf-8');
      return JSON.parse(data);
    }
  } catch {
    // fallback
  }
  return null;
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
    },
    updatedAt: new Date().toISOString(),
  };
}

function normalizeDatabasePayload(db: any) {
  if (!db || typeof db !== 'object') return getCleanInitialDatabase();
  return {
    ...db,
    users: normalizeUsersList(db.users),
    patients: Array.isArray(db.patients)
      ? db.patients.map(normalizePatientRecord).filter(Boolean)
      : [],
    orders: Array.isArray(db.orders)
      ? db.orders.map(normalizeOrderRecord).filter(Boolean)
      : [],
    menus:
      Array.isArray(db.menus) && db.menus.length > 0
        ? db.menus.map(normalizeMenuRecord).filter(Boolean)
        : INITIAL_MENUS,
    rooms:
      Array.isArray(db.rooms) && db.rooms.length > 0
        ? db.rooms.map(normalizeRoomRecord).filter(Boolean)
        : INITIAL_ROOMS,
    dietTypes:
      Array.isArray(db.dietTypes) && db.dietTypes.length > 0
        ? db.dietTypes.map(normalizeDietRecord).filter(Boolean)
        : INITIAL_DIET_TYPES,
    providers:
      Array.isArray(db.providers) && db.providers.length > 0
        ? db.providers.map(normalizeProviderRecord).filter(Boolean)
        : INITIAL_PROVIDERS,
    auditLogs: Array.isArray(db.auditLogs) ? db.auditLogs : [],
    settings: {
      ...INITIAL_APP_SETTINGS,
      ...(loadStoredSettings() || {}),
      ...(db.settings && typeof db.settings === 'object' ? db.settings : {}),
    },
  };
}

function loadStoredDatabase() {
  if (inMemoryDatabase) return inMemoryDatabase;

  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const data = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        inMemoryDatabase = normalizeDatabasePayload(parsed);
        return inMemoryDatabase;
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
  inMemoryDatabase = normalized;
  try {
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(normalized, null, 2), 'utf-8');
  } catch {
    // write error fallback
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
      ? gasDb.menus.map(normalizeMenuRecord).filter(Boolean)
      : currentDb.menus;

  const normalizedRooms =
    Array.isArray(gasDb.rooms) && gasDb.rooms.length > 0
      ? gasDb.rooms.map(normalizeRoomRecord).filter(Boolean)
      : currentDb.rooms;

  const normalizedDietTypes =
    Array.isArray(gasDb.dietTypes) && gasDb.dietTypes.length > 0
      ? gasDb.dietTypes.map(normalizeDietRecord).filter(Boolean)
      : currentDb.dietTypes;

  const normalizedProviders =
    Array.isArray(gasDb.providers) && gasDb.providers.length > 0
      ? gasDb.providers.map(normalizeProviderRecord).filter(Boolean)
      : currentDb.providers;

  const mergedSettings = {
    ...currentDb.settings,
    ...(gasDb.settings && typeof gasDb.settings === 'object' ? gasDb.settings : {}),
    gasWebAppUrl: activeGasUrl || gasDb.settings?.gasWebAppUrl || currentDb.settings?.gasWebAppUrl || '',
    lastGasSyncAt: new Date().toISOString(),
  };

  return {
    ...currentDb,
    users: normalizedUsers,
    patients: normalizedPatients,
    orders: normalizedOrders,
    menus: normalizedMenus.length > 0 ? normalizedMenus : INITIAL_MENUS,
    rooms: normalizedRooms.length > 0 ? normalizedRooms : INITIAL_ROOMS,
    dietTypes: normalizedDietTypes.length > 0 ? normalizedDietTypes : INITIAL_DIET_TYPES,
    providers: normalizedProviders.length > 0 ? normalizedProviders : INITIAL_PROVIDERS,
    auditLogs: Array.isArray(gasDb.auditLogs) && gasDb.auditLogs.length > 0 ? gasDb.auditLogs : currentDb.auditLogs,
    settings: mergedSettings,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Trigger forward sync to Google Apps Script Web App
 */
async function forwardSyncToGas(gasWebAppUrl: string, database: any) {
  if (!isValidGasWebAppUrl(gasWebAppUrl)) {
    return null;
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

    const response = await fetch(gasWebAppUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'syncAll',
        payload,
      }),
      redirect: 'follow',
    });

    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      return { status: 'RAW', text };
    }
  } catch (err: any) {
    return { status: 'ERROR', error: err?.message };
  }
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
  const response = await fetch(`${cleanUrl}${separator}action=getDatabase`, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });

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

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const syncWithGas = searchParams.get('sync') === 'true';

    let currentDb = loadStoredDatabase();
    const gasUrl = currentDb.settings?.gasWebAppUrl || loadStoredSettings()?.gasWebAppUrl || '';
    let source = 'SERVER_GLOBAL_PERSISTENT';

    if (syncWithGas && isValidGasWebAppUrl(gasUrl)) {
      try {
        const gasDb = await pullDatabaseFromGas(gasUrl);
        if (gasDb) {
          currentDb = saveStoredDatabase(mergeGasDatabase(currentDb, gasDb, gasUrl));
          source = 'GOOGLE_SPREADSHEET_LIVE';
        }
      } catch (e) {
        console.warn('Sync from GAS on GET skipped:', e);
      }
    }

    return NextResponse.json({
      success: true,
      database: currentDb,
      source,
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
    const gasUrl = String(
      body.gasWebAppUrl || currentDb.settings?.gasWebAppUrl || loadStoredSettings()?.gasWebAppUrl || ''
    ).trim();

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

      try {
        const gasDb = await pullDatabaseFromGas(gasUrl);
        const mergedDb = saveStoredDatabase(mergeGasDatabase(currentDb, gasDb, gasUrl));

        // Pastikan pengaturan global ikut tersimpan bila URL baru dimasukkan dari portal login
        try {
          fs.writeFileSync(SETTINGS_FILE_PATH, JSON.stringify(mergedDb.settings, null, 2), 'utf-8');
        } catch {
          // ignore
        }

        return NextResponse.json({
          success: true,
          message: `Berhasil menarik ${mergedDb.users.length} akun pengguna, ${mergedDb.patients.length} pasien, dan ${mergedDb.orders.length} transaksi langsung dari Google Spreadsheet!`,
          database: mergedDb,
        });
      } catch (err: any) {
        return NextResponse.json(
          { success: false, message: err?.message || 'Gagal menarik data dari Google Sheets.' },
          { status: 500 }
        );
      }
    }

    // Update database menyeluruh
    const incomingDb = body.database || body;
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
      settings:
        incomingDb.settings !== undefined
          ? { ...currentDb.settings, ...incomingDb.settings }
          : currentDb.settings,
      updatedAt: new Date().toISOString(),
    });

    // Forward sync ke GAS bila diminta
    if (isValidGasWebAppUrl(gasUrl) && body.syncWithGas === true) {
      forwardSyncToGas(gasUrl, updatedDb).catch((err) => {
        console.warn('Background GAS sync failed:', err);
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Database berhasil disimpan permanen dan disinkronkan.',
      updatedAt: updatedDb.updatedAt,
      database: updatedDb,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || 'Gagal menyimpan database global' },
      { status: 500 }
    );
  }
}
