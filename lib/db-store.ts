'use client';

import {
  AppSettings,
  AuditLogEntry,
  DietType,
  DigitalSignature,
  MealOrder,
  MealSchedule,
  MenuItem,
  Patient,
  Provider,
  QualityCheckItem,
  SopStatus,
  UserProfile,
  UserRole,
} from '@/types/nutrition';
import {
  DEFAULT_QUALITY_CHECKLIST_TEMPLATE,
  INITIAL_APP_SETTINGS,
  INITIAL_AUDIT_LOGS,
  INITIAL_DIET_TYPES,
  INITIAL_MEAL_ORDERS,
  INITIAL_MENUS,
  INITIAL_PATIENTS,
  INITIAL_PROVIDERS,
  INITIAL_ROOMS,
  INITIAL_USERS,
  UNAUTHENTICATED_SESSION_USER,
} from './initial-data';
import { calculateAgeAtDate, getTodayISODateJakarta } from './date-utils';
import {
  deriveSafeUsername,
  isValidEmail,
  isValidGasWebAppUrl,
  normalizeDietRecord,
  normalizeMenuRecord,
  normalizeOrderRecord,
  normalizePatientRecord,
  normalizeProviderRecord,
  normalizeRoomRecord,
  normalizeUserProfile,
  normalizeUserRole,
  normalizeUserStatus,
  normalizeUsersList,
  safeString,
} from './data-normalizer';

const STORAGE_KEY_PREFIX = 'SI_PANTAI_GIZI_';

const LEGACY_DUMMY_IDS = new Set([
  'USR-ADMIN-01',
  'USR-DOC-01',
  'USR-NURSE-01',
  'USR-NUTR-01',
  'USR-PROV-01',
  'USR-WAITER-01',
]);

function filterLegacyDummyUsers(users: UserProfile[]): UserProfile[] {
  return users.filter(
    (u) =>
      !(
        LEGACY_DUMMY_IDS.has(u.id) &&
        u.email.toLowerCase().endsWith('@puskesmas.id') &&
        u.password === 'password123'
      )
  );
}

interface DatabaseState {
  users: UserProfile[];
  currentUser: UserProfile;
  patients: Patient[];
  rooms: typeof INITIAL_ROOMS;
  dietTypes: DietType[];
  menus: MenuItem[];
  providers: Provider[];
  orders: MealOrder[];
  auditLogs: AuditLogEntry[];
  settings: AppSettings;
}

const LEGACY_ROOM_IDS_CLIENT = new Set([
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

const LEGACY_ROOM_NAMES_CLIENT = new Set([
  'Ruang Rawat Inap Lt. 1',
  'Ruang Rawat Inap Lt. 2 Laki-laki',
  'Ruang Rawat Inap Lt. 2 Perempuan',
  'Ruang Rawat Inap Lt. 2 Anak-anak',
]);

function normalizeRoomsClient(rawRooms: any[]): typeof INITIAL_ROOMS {
  const parsed = rawRooms.map(normalizeRoomRecord).filter(Boolean) as typeof INITIAL_ROOMS;
  if (parsed.length === 0) return INITIAL_ROOMS;
  const filtered = parsed.filter(
    (r) => !LEGACY_ROOM_IDS_CLIENT.has(r.id) && !LEGACY_ROOM_NAMES_CLIENT.has(r.room)
  );
  return filtered.length > 0 ? filtered : INITIAL_ROOMS;
}

function normalizeMenusClient(rawMenus: any[]): MenuItem[] {
  const parsed = rawMenus.map(normalizeMenuRecord).filter(Boolean) as MenuItem[];
  if (parsed.length === 0) return INITIAL_MENUS;
  const isLegacyDefault =
    parsed.length === 3 &&
    parsed.some((m) => m.code === 'SARAPAN-25K' && m.pricePerPortion === 25000) &&
    parsed.some((m) => m.code === 'SIANG-47K' && m.pricePerPortion === 47000) &&
    parsed.some((m) => m.code === 'MALAM-47K' && m.pricePerPortion === 47000);
  return isLegacyDefault ? INITIAL_MENUS : parsed;
}

export class DbStore {
  private static instance: DbStore;
  private state: DatabaseState;
  private listeners: Set<() => void> = new Set();
  private syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private autoSyncIntervalTimer: ReturnType<typeof setInterval> | null = null;
  private isAutoSyncActive: boolean = true;
  private isSyncingWithGas: boolean = false;
  private isPollingServer: boolean = false;
  private isHydrated: boolean = false;
  private isServerSaveInFlight: boolean = false;
  private localMutationSeq: number = 0;
  private ackedServerMutationSeq: number = 0;
  private lastServerWriteVersion: number = -1;
  private serverSavePromise: Promise<void> | null = null;
  private hasPendingServerSave: boolean = false;
  private hasPendingChanges: boolean = false;
  private storageListenerAttached: boolean = false;
  private networkListenersAttached: boolean = false;
  private lastServerUpdatedAt: string | null = null;
  private lastSettingsUpdatedAt: string | null = null;
  private autoRefreshTickCount: number = 0;
  private lastAutoSyncStatus: { success: boolean; message: string; timestamp: string } | null = null;

  private constructor() {
    this.state = this.loadInitialState();
  }

  public static getInstance(): DbStore {
    if (!DbStore.instance) {
      DbStore.instance = new DbStore();
    }
    return DbStore.instance;
  }

  private loadInitialState(): DatabaseState {
    return {
      users: INITIAL_USERS,
      currentUser: UNAUTHENTICATED_SESSION_USER,
      patients: INITIAL_PATIENTS,
      rooms: INITIAL_ROOMS,
      dietTypes: INITIAL_DIET_TYPES,
      menus: INITIAL_MENUS,
      providers: INITIAL_PROVIDERS,
      orders: INITIAL_MEAL_ORDERS,
      auditLogs: INITIAL_AUDIT_LOGS,
      settings: INITIAL_APP_SETTINGS,
    };
  }

  public getIsHydrated(): boolean {
    return this.isHydrated;
  }

  public isAuthenticated(): boolean {
    return Boolean(this.state.currentUser && this.state.currentUser.id !== UNAUTHENTICATED_SESSION_USER.id);
  }

  private applyDatabaseSnapshot(db: any) {
    if (!db || typeof db !== 'object') return;

    if (Array.isArray(db.users)) {
      this.state.users = filterLegacyDummyUsers(normalizeUsersList(db.users));
    }
    if (Array.isArray(db.patients)) {
      this.state.patients = db.patients.map(normalizePatientRecord).filter(Boolean) as Patient[];
    }
    if (Array.isArray(db.orders)) {
      this.state.orders = db.orders.map(normalizeOrderRecord).filter(Boolean) as MealOrder[];
    }
    if (Array.isArray(db.rooms) && db.rooms.length > 0) {
      this.state.rooms = normalizeRoomsClient(db.rooms);
    }
    if (Array.isArray(db.menus) && db.menus.length > 0) {
      this.state.menus = normalizeMenusClient(db.menus);
    }
    if (Array.isArray(db.dietTypes) && db.dietTypes.length > 0) {
      this.state.dietTypes = db.dietTypes.map(normalizeDietRecord).filter(Boolean) as DietType[];
    }
    if (Array.isArray(db.providers) && db.providers.length > 0) {
      this.state.providers = db.providers.map(normalizeProviderRecord).filter(Boolean) as Provider[];
    }
    if (Array.isArray(db.auditLogs)) {
      this.state.auditLogs = db.auditLogs;
    }
    if (db.settings && typeof db.settings === 'object') {
      this.state.settings = {
        ...INITIAL_APP_SETTINGS,
        ...this.state.settings,
        ...db.settings,
      };
    }
    if (typeof db.updatedAt === 'string' && db.updatedAt) {
      this.lastServerUpdatedAt = db.updatedAt;
    }
    if (typeof db.settings?.updatedAt === 'string' && db.settings.updatedAt) {
      this.lastSettingsUpdatedAt = db.settings.updatedAt;
    }
  }

  private restoreCurrentUserFromStorage() {
    if (typeof window === 'undefined') return;
    const storedCurrentUser = localStorage.getItem(`${STORAGE_KEY_PREFIX}currentUser`);
    if (storedCurrentUser) {
      try {
        const parsed = JSON.parse(storedCurrentUser);
        const parsedEmail = safeString(parsed?.email).toLowerCase();
        const parsedUsername = safeString(parsed?.username).toLowerCase();
        const match = this.state.users.find(
          (u) =>
            u.id === parsed?.id ||
            (parsedEmail && u.email.toLowerCase() === parsedEmail) ||
            (parsedUsername && (u.username || '').toLowerCase() === parsedUsername)
        );
        if (match && match.status !== 'INACTIVE') {
          this.state.currentUser = match;
          localStorage.setItem(`${STORAGE_KEY_PREFIX}session_active`, 'true');
          return;
        }
      } catch {
        // ignore invalid json
      }
    }
    this.state.currentUser = UNAUTHENTICATED_SESSION_USER;
    localStorage.removeItem(`${STORAGE_KEY_PREFIX}currentUser`);
    localStorage.removeItem(`${STORAGE_KEY_PREFIX}session_active`);
  }

  private attachCrossTabSyncListener() {
    if (typeof window === 'undefined') return;
    if (!this.storageListenerAttached) {
      this.storageListenerAttached = true;
      window.addEventListener('storage', (e) => {
        if (e.key === `${STORAGE_KEY_PREFIX}currentUser` || e.key === `${STORAGE_KEY_PREFIX}session_active`) {
          this.restoreCurrentUserFromStorage();
          this.notify();
        }
      });
    }
    if (!this.networkListenersAttached) {
      this.networkListenersAttached = true;
      window.addEventListener('online', () => {
        if (this.localMutationSeq > this.ackedServerMutationSeq) {
          this.flushServerSaveQueue();
        } else {
          this.pollServerDatabase(true);
        }
      });
      window.addEventListener('beforeunload', () => {
        if (this.localMutationSeq > this.ackedServerMutationSeq) {
          this.tryKeepaliveFlush();
        }
      });
    }
  }

  private buildFullPayload() {
    return {
      users: this.state.users,
      patients: this.state.patients,
      orders: this.state.orders,
      rooms: this.state.rooms,
      dietTypes: this.state.dietTypes,
      menus: this.state.menus,
      providers: this.state.providers,
      auditLogs: this.state.auditLogs,
      settings: this.state.settings,
    };
  }

  private tryKeepaliveFlush() {
    if (typeof window === 'undefined') return;
    try {
      const bodyStr = JSON.stringify({ database: this.buildFullPayload(), syncWithGas: true });
      if (bodyStr.length <= 60000) {
        fetch('/api/database', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyStr,
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // ignore unload flush errors
    }
  }

  private updateSyncStatusFromMeta(syncMeta: any) {
    if (!syncMeta || typeof syncMeta !== 'object') return;
    if (typeof syncMeta.serverWriteVersion === 'number') {
      this.lastServerWriteVersion = syncMeta.serverWriteVersion;
    }
    const ts = safeString(syncMeta.lastGasSyncAt) || new Date().toISOString();
    if (syncMeta.pendingGasSync) {
      this.hasPendingChanges = true;
      this.lastAutoSyncStatus = {
        success: false,
        message:
          safeString(syncMeta.lastGasSyncError) ||
          'Data tersimpan di server global, menunggu sinkronisasi otomatis ke Google Spreadsheet...',
        timestamp: ts,
      };
    } else if (syncMeta.lastGasSyncError) {
      this.lastAutoSyncStatus = {
        success: false,
        message: safeString(syncMeta.lastGasSyncError),
        timestamp: ts,
      };
    } else if (syncMeta.gasConnected && syncMeta.lastGasSyncAt) {
      this.hasPendingChanges = false;
      this.lastAutoSyncStatus = {
        success: true,
        message: 'Tersinkronisasi otomatis ke Google Spreadsheet (db_debby V3)',
        timestamp: syncMeta.lastGasSyncAt,
      };
    }
  }

  public async hydrateFromLocalStorage(): Promise<void> {
    if (typeof window === 'undefined') return;

    try {
      // 1. Selalu tarik dari API database server & Google Spreadsheet (?sync=true) saat aplikasi dibuka
      try {
        const res = await fetch('/api/database?sync=true', { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          if (json?.success && json?.database && typeof json.database === 'object') {
            this.applyDatabaseSnapshot(json.database);
            this.updateSyncStatusFromMeta(json.syncMeta);
            this.restoreCurrentUserFromStorage();
            this.isHydrated = true;
            this.attachCrossTabSyncListener();
            this.syncToLocalStorageOnly();
            this.notify();
            this.startAutoSyncLoop(1000);
            return;
          }
        }
      } catch (serverErr) {
        console.warn('Gagal memuat database global server, beralih ke cache lokal:', serverErr);
      }

      // 2. Fallback offline cache di LocalStorage (tetap dinormalisasi & dibersihkan dari akun dummy lama)
      const storedOrders = localStorage.getItem(`${STORAGE_KEY_PREFIX}orders`);
      const storedPatients = localStorage.getItem(`${STORAGE_KEY_PREFIX}patients`);
      const storedUsers = localStorage.getItem(`${STORAGE_KEY_PREFIX}users`);
      const storedMenus = localStorage.getItem(`${STORAGE_KEY_PREFIX}menus`);
      const storedDietTypes = localStorage.getItem(`${STORAGE_KEY_PREFIX}dietTypes`);
      const storedProviders = localStorage.getItem(`${STORAGE_KEY_PREFIX}providers`);
      const storedAuditLogs = localStorage.getItem(`${STORAGE_KEY_PREFIX}auditLogs`);
      const storedSettings = localStorage.getItem(`${STORAGE_KEY_PREFIX}settings`);
      const storedRooms = localStorage.getItem(`${STORAGE_KEY_PREFIX}rooms`);

      const parsedUsers = storedUsers
        ? filterLegacyDummyUsers(normalizeUsersList(JSON.parse(storedUsers)))
        : [];
      const parsedSettings = storedSettings ? JSON.parse(storedSettings) : this.state.settings;

      this.state = {
        users: parsedUsers,
        currentUser: UNAUTHENTICATED_SESSION_USER,
        patients: storedPatients
          ? (JSON.parse(storedPatients).map(normalizePatientRecord).filter(Boolean) as Patient[])
          : [],
        rooms: storedRooms
          ? normalizeRoomsClient(JSON.parse(storedRooms))
          : INITIAL_ROOMS,
        dietTypes: storedDietTypes
          ? (JSON.parse(storedDietTypes).map(normalizeDietRecord).filter(Boolean) as DietType[])
          : INITIAL_DIET_TYPES,
        menus: storedMenus
          ? normalizeMenusClient(JSON.parse(storedMenus))
          : INITIAL_MENUS,
        providers: storedProviders
          ? (JSON.parse(storedProviders).map(normalizeProviderRecord).filter(Boolean) as Provider[])
          : INITIAL_PROVIDERS,
        orders: storedOrders
          ? (JSON.parse(storedOrders).map(normalizeOrderRecord).filter(Boolean) as MealOrder[])
          : [],
        auditLogs: storedAuditLogs ? JSON.parse(storedAuditLogs) : [],
        settings: {
          ...INITIAL_APP_SETTINGS,
          ...this.state.settings,
          ...parsedSettings,
        },
      };

      this.restoreCurrentUserFromStorage();
      this.isHydrated = true;
      this.attachCrossTabSyncListener();
      this.syncToLocalStorageOnly();
      this.notify();
      this.startAutoSyncLoop(1000);
    } catch {
      this.isHydrated = true;
      this.notify();
    }
  }

  public syncToLocalStorageOnly() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}orders`, JSON.stringify(this.state.orders));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}patients`, JSON.stringify(this.state.patients));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}users`, JSON.stringify(this.state.users));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}currentUser`, JSON.stringify(this.state.currentUser));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}menus`, JSON.stringify(this.state.menus));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}dietTypes`, JSON.stringify(this.state.dietTypes));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}providers`, JSON.stringify(this.state.providers));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}auditLogs`, JSON.stringify(this.state.auditLogs));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}settings`, JSON.stringify(this.state.settings));
      localStorage.setItem(`${STORAGE_KEY_PREFIX}rooms`, JSON.stringify(this.state.rooms));
    } catch (e) {
      console.warn('Could not save to localStorage:', e);
    }
  }

  private saveState() {
    if (typeof window === 'undefined') return;
    this.localMutationSeq += 1;
    this.hasPendingServerSave = true;
    this.hasPendingChanges = true;
    this.syncToLocalStorageOnly();
    this.notify();

    // Simpan ke database global server + antrean persisten Google Spreadsheet (single-flight serialized)
    this.flushServerSaveQueue();
  }

  private flushServerSaveQueue(): Promise<void> {
    if (typeof window === 'undefined') return Promise.resolve();
    if (this.serverSavePromise) {
      return this.serverSavePromise;
    }

    this.serverSavePromise = (async () => {
      this.isServerSaveInFlight = true;
      this.isSyncingWithGas = true;
      try {
        while (this.ackedServerMutationSeq < this.localMutationSeq) {
          const targetSeq = this.localMutationSeq;
          try {
            const res = await fetch('/api/database', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                database: this.buildFullPayload(),
                syncWithGas: true,
              }),
            });

            if (!res.ok) {
              this.lastAutoSyncStatus = {
                success: false,
                message: `Gagal menyimpan ke server (${res.status}). Akan dicoba ulang otomatis setiap 1 detik.`,
                timestamp: new Date().toISOString(),
              };
              break;
            }

            const json = await res.json();
            if (!json?.success) {
              this.lastAutoSyncStatus = {
                success: false,
                message: json?.message || 'Penyimpanan gagal. Akan dicoba ulang otomatis.',
                timestamp: new Date().toISOString(),
              };
              break;
            }

            this.ackedServerMutationSeq = targetSeq;
            if (json.updatedAt) {
              this.lastServerUpdatedAt = json.updatedAt;
            }
            if (json?.database?.settings?.updatedAt) {
              this.lastSettingsUpdatedAt = json.database.settings.updatedAt;
            }
            if (json?.database?.settings?.lastGasSyncAt) {
              this.state.settings.lastGasSyncAt = json.database.settings.lastGasSyncAt;
            }

            this.updateSyncStatusFromMeta(json.syncMeta);
            if (json.gasSynced) {
              this.hasPendingChanges = false;
              this.lastAutoSyncStatus = {
                success: true,
                message: 'Tersimpan permanen di server global & Google Spreadsheet',
                timestamp: json.database?.settings?.lastGasSyncAt || new Date().toISOString(),
              };
            } else if (json.pendingGasSync) {
              this.hasPendingChanges = true;
            }

            this.syncToLocalStorageOnly();
            this.notify();
          } catch (err: any) {
            this.lastAutoSyncStatus = {
              success: false,
              message: err?.message || 'Koneksi terputus. Data aman di lokal & akan otomatis dikirim ulang.',
              timestamp: new Date().toISOString(),
            };
            break;
          }
        }
      } finally {
        this.isServerSaveInFlight = false;
        this.isSyncingWithGas = false;
        this.hasPendingServerSave = this.ackedServerMutationSeq < this.localMutationSeq;
        this.serverSavePromise = null;
      }
    })();

    return this.serverSavePromise;
  }

  private async pollServerDatabase(syncWithGas = false) {
    if (typeof window === 'undefined') return;
    if (
      this.isPollingServer ||
      this.isServerSaveInFlight ||
      this.localMutationSeq > this.ackedServerMutationSeq
    ) {
      return;
    }

    this.isPollingServer = true;
    try {
      const endpoint = syncWithGas ? '/api/database?sync=true' : '/api/database';
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (!json?.success || !json?.database || typeof json.database !== 'object') return;
      if (this.isServerSaveInFlight || this.localMutationSeq > this.ackedServerMutationSeq) return;

      const incomingUpdatedAt = safeString(json.database.updatedAt);
      const incomingSettingsUpdatedAt = safeString(json.database.settings?.updatedAt);
      const incomingGasUrl = safeString(json.database.settings?.gasWebAppUrl);
      const currentGasUrl = safeString(this.state.settings.gasWebAppUrl);
      const incomingWriteVersion =
        typeof json.syncMeta?.serverWriteVersion === 'number'
          ? json.syncMeta.serverWriteVersion
          : this.lastServerWriteVersion;

      const hasChange =
        (incomingUpdatedAt && incomingUpdatedAt !== this.lastServerUpdatedAt) ||
        (incomingSettingsUpdatedAt && incomingSettingsUpdatedAt !== this.lastSettingsUpdatedAt) ||
        incomingWriteVersion !== this.lastServerWriteVersion ||
        incomingGasUrl !== currentGasUrl ||
        (Array.isArray(json.database.users) && json.database.users.length !== this.state.users.length) ||
        (Array.isArray(json.database.orders) && json.database.orders.length !== this.state.orders.length) ||
        (Array.isArray(json.database.patients) && json.database.patients.length !== this.state.patients.length);

      this.updateSyncStatusFromMeta(json.syncMeta);

      if (hasChange) {
        this.applyDatabaseSnapshot(json.database);
        this.restoreCurrentUserFromStorage();
        this.syncToLocalStorageOnly();
        this.notify();
      }
    } catch {
      // ignore transient network errors during background poll
    } finally {
      this.isPollingServer = false;
    }
  }

  // --- Auto-Sync to Google Apps Script & Global Cross-Browser Auto-Refresh (1 Detik) ---
  public isAutoSyncRunning(): boolean {
    return this.isAutoSyncActive;
  }

  public setAutoSyncRunning(active: boolean) {
    this.isAutoSyncActive = active;
    if (active) {
      this.startAutoSyncLoop(1000);
      if (this.localMutationSeq > this.ackedServerMutationSeq) {
        this.flushServerSaveQueue();
      } else if (this.hasPendingChanges) {
        this.triggerBackgroundGasSync(true);
      }
    }
    this.notify();
  }

  public getAutoSyncStatus() {
    return this.lastAutoSyncStatus;
  }

  public startAutoSyncLoop(intervalMs = 1000) {
    if (typeof window === 'undefined') return;
    if (this.autoSyncIntervalTimer) {
      clearInterval(this.autoSyncIntervalTimer);
      this.autoSyncIntervalTimer = null;
    }

    this.autoSyncIntervalTimer = setInterval(() => {
      if (!this.isAutoSyncActive) return;

      // Prioritas #1: Jika ada input lokal yang belum terkonfirmasi server, kirim ulang sekarang!
      if (this.localMutationSeq > this.ackedServerMutationSeq) {
        if (!this.isServerSaveInFlight) {
          this.flushServerSaveQueue();
        }
        return;
      }

      // Prioritas #2: Refresh global setiap 1 detik (server menarik dari GAS secara single-flight)
      this.autoRefreshTickCount += 1;
      this.pollServerDatabase(false);
    }, intervalMs);
  }

  public triggerBackgroundGasSync(immediate = false) {
    if (typeof window === 'undefined') return;
    if (this.syncDebounceTimer) {
      clearTimeout(this.syncDebounceTimer);
      this.syncDebounceTimer = null;
    }

    const runSync = async () => {
      if (this.localMutationSeq > this.ackedServerMutationSeq) {
        await this.flushServerSaveQueue();
        return;
      }
      const gasUrl = safeString(this.state.settings.gasWebAppUrl);
      if (!isValidGasWebAppUrl(gasUrl) || this.isSyncingWithGas) return;

      this.isSyncingWithGas = true;
      try {
        const res = await fetch('/api/database', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'forceSyncToGas', gasWebAppUrl: gasUrl }),
        });
        const json = await res.json();
        this.updateSyncStatusFromMeta(json.syncMeta);
        if (json?.success) {
          const nowIso = json.syncMeta?.lastGasSyncAt || new Date().toISOString();
          this.state.settings.lastGasSyncAt = nowIso;
          this.hasPendingChanges = false;
          this.lastAutoSyncStatus = {
            success: true,
            message: 'Tersinkronisasi otomatis ke Google Spreadsheet',
            timestamp: nowIso,
          };
          this.notify();
        } else {
          this.hasPendingChanges = true;
          this.lastAutoSyncStatus = {
            success: false,
            message: json?.message || 'Gagal sinkronisasi ke Google Sheets',
            timestamp: new Date().toISOString(),
          };
        }
      } catch (err: any) {
        this.hasPendingChanges = true;
        this.lastAutoSyncStatus = {
          success: false,
          message: err?.message || 'Gagal sinkronisasi background ke Google Sheets',
          timestamp: new Date().toISOString(),
        };
      } finally {
        this.isSyncingWithGas = false;
      }
    };

    if (immediate) {
      runSync();
    } else {
      this.syncDebounceTimer = setTimeout(runSync, 150);
    }
  }

  public triggerManualSyncToGas() {
    this.hasPendingChanges = true;
    this.triggerBackgroundGasSync(true);
  }

  /**
   * Tarik seluruh data real dari Google Spreadsheet sekarang
   */
  public async pullLiveDatabaseFromGas(overrideGasUrl?: string): Promise<{ success: boolean; message: string; data?: any }> {
    if (typeof window === 'undefined') return { success: false, message: 'Window undefined' };
    const gasUrl = safeString(overrideGasUrl || this.state.settings.gasWebAppUrl);
    if (!isValidGasWebAppUrl(gasUrl)) {
      return {
        success: false,
        message: 'URL Web App Google Apps Script belum diisi atau formatnya tidak valid (harus diawali https://script.google.com/macros/s/...).',
      };
    }

    try {
      if (overrideGasUrl) {
        this.state.settings = {
          ...this.state.settings,
          gasWebAppUrl: gasUrl,
        };
      }

      const res = await fetch('/api/database', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pullFromGas', gasWebAppUrl: gasUrl }),
      });

      const json = await res.json();
      if (json.success && json.database) {
        this.applyDatabaseSnapshot(json.database);
        this.updateSyncStatusFromMeta(json.syncMeta);
        this.restoreCurrentUserFromStorage();
        this.hasPendingChanges = false;
        this.syncToLocalStorageOnly();
        this.notify();
        return {
          success: true,
          message: json.message || `Berhasil menarik ${this.state.users.length} akun pengguna & data real dari Google Spreadsheet!`,
          data: json.database,
        };
      }
      return { success: false, message: json.message || 'Gagal menarik data dari Spreadsheet' };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Koneksi ke server gagal' };
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  // --- User & Role Management ---
  public getCurrentUser(): UserProfile {
    return this.state.currentUser || UNAUTHENTICATED_SESSION_USER;
  }

  public setCurrentUser(user: UserProfile) {
    const normalized = normalizeUserProfile(user) || user;
    this.state.currentUser = normalized;
    if (typeof window !== 'undefined' && normalized.id !== UNAUTHENTICATED_SESSION_USER.id) {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}session_active`, 'true');
    }
    this.syncToLocalStorageOnly();
    this.notify();
  }

  public logout() {
    this.state.currentUser = UNAUTHENTICATED_SESSION_USER;
    if (typeof window !== 'undefined') {
      localStorage.removeItem(`${STORAGE_KEY_PREFIX}currentUser`);
      localStorage.removeItem(`${STORAGE_KEY_PREFIX}session_active`);
    }
    this.notify();
  }

  public switchRole(role: UserRole) {
    const userForRole = this.state.users.find((u) => u.role === role && u.status !== 'INACTIVE');
    if (userForRole) {
      this.setCurrentUser(userForRole);
    }
  }

  public getUsers(): UserProfile[] {
    return [...this.state.users];
  }

  public addUser(userData: {
    name: string;
    nipOrNik: string;
    role: UserRole;
    email: string;
    username?: string;
    password?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    phoneNumber?: string;
    unitOrWard?: string;
    providerId?: string;
  }): { success: boolean; message: string; user?: UserProfile } {
    const cleanName = safeString(userData.name);
    const cleanNip = safeString(userData.nipOrNik);
    const cleanEmail = safeString(userData.email).toLowerCase();
    const cleanRole = normalizeUserRole(userData.role);
    const cleanPassword = safeString(userData.password);
    const cleanUsername = deriveSafeUsername(userData.username, cleanEmail, cleanNip, cleanName);

    if (!cleanName) {
      return { success: false, message: 'Nama lengkap petugas wajib diisi.' };
    }
    if (!cleanNip) {
      return { success: false, message: 'NIP / NIK petugas wajib diisi.' };
    }
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      return { success: false, message: 'Format alamat email petugas tidak valid.' };
    }
    if ((cleanRole === 'ADMIN' || cleanRole === 'AHLI_GIZI') && cleanPassword.length < 6) {
      return {
        success: false,
        message: 'Akun Admin dan Ahli Gizi wajib memiliki kata sandi minimal 6 karakter.',
      };
    }

    const duplicate = this.state.users.find(
      (u) =>
        (cleanEmail && u.email.toLowerCase() === cleanEmail) ||
        (cleanUsername && (u.username || '').toLowerCase() === cleanUsername.toLowerCase())
    );
    if (duplicate) {
      return {
        success: false,
        message: `Email atau username sudah digunakan oleh akun ${duplicate.name}.`,
      };
    }

    const id = `USR-${Date.now().toString().slice(-6)}`;
    const newUser: UserProfile = {
      id,
      name: cleanName,
      nipOrNik: cleanNip,
      role: cleanRole,
      email: cleanEmail,
      username: cleanUsername,
      password: cleanPassword,
      status: normalizeUserStatus(userData.status),
      phoneNumber: safeString(userData.phoneNumber),
      unitOrWard: safeString(userData.unitOrWard),
      providerId: cleanRole === 'PENYEDIA' ? safeString(userData.providerId) || undefined : undefined,
    };

    this.state.users.push(newUser);
    this.logAudit('CREATE_USER', 'Manajemen Pengguna', newUser.id, `Pengguna baru ${newUser.name} (${newUser.role}) ditambahkan`);
    this.saveState();
    return { success: true, message: `Pengguna ${newUser.name} berhasil ditambahkan dan disinkronkan.`, user: newUser };
  }

  public updateUser(id: string, updates: Partial<UserProfile>): { success: boolean; message: string; user?: UserProfile } {
    const userIndex = this.state.users.findIndex((u) => u.id === id);
    if (userIndex === -1) return { success: false, message: 'Pengguna tidak ditemukan.' };

    const existing = this.state.users[userIndex];
    const nextEmail = updates.email !== undefined ? safeString(updates.email).toLowerCase() : existing.email;
    const nextName = updates.name !== undefined ? safeString(updates.name) : existing.name;
    const nextNip = updates.nipOrNik !== undefined ? safeString(updates.nipOrNik) : existing.nipOrNik;
    const nextRole = updates.role !== undefined ? normalizeUserRole(updates.role) : existing.role;
    const nextUsername =
      updates.username !== undefined
        ? deriveSafeUsername(updates.username, nextEmail, nextNip, nextName)
        : existing.username;

    if (!nextName) {
      return { success: false, message: 'Nama lengkap petugas wajib diisi.' };
    }
    if (!nextEmail || !isValidEmail(nextEmail)) {
      return { success: false, message: 'Format alamat email tidak valid.' };
    }

    const duplicate = this.state.users.find(
      (u) =>
        u.id !== id &&
        ((nextEmail && u.email.toLowerCase() === nextEmail) ||
          (nextUsername && (u.username || '').toLowerCase() === nextUsername.toLowerCase()))
    );
    if (duplicate) {
      return {
        success: false,
        message: `Email atau username bentrok dengan akun ${duplicate.name}.`,
      };
    }

    const nextPassword =
      updates.password !== undefined && safeString(updates.password).length > 0
        ? safeString(updates.password)
        : existing.password || '';

    if ((nextRole === 'ADMIN' || nextRole === 'AHLI_GIZI') && nextPassword.length < 6) {
      return {
        success: false,
        message: 'Akun Admin dan Ahli Gizi wajib memiliki kata sandi minimal 6 karakter.',
      };
    }

    const mergedUser: UserProfile = {
      ...existing,
      ...updates,
      name: nextName,
      nipOrNik: nextNip,
      role: nextRole,
      email: nextEmail,
      username: nextUsername,
      password: nextPassword,
      status: updates.status !== undefined ? normalizeUserStatus(updates.status) : existing.status,
      phoneNumber: updates.phoneNumber !== undefined ? safeString(updates.phoneNumber) : existing.phoneNumber,
      unitOrWard: updates.unitOrWard !== undefined ? safeString(updates.unitOrWard) : existing.unitOrWard,
      providerId:
        nextRole === 'PENYEDIA'
          ? updates.providerId !== undefined
            ? safeString(updates.providerId) || undefined
            : existing.providerId
          : undefined,
    };

    this.state.users[userIndex] = mergedUser;
    if (this.state.currentUser.id === id) {
      this.state.currentUser = mergedUser;
    }
    this.logAudit('UPDATE_USER', 'Manajemen Pengguna', id, `Data pengguna ${mergedUser.name} diperbarui`);
    this.saveState();
    return { success: true, message: `Data pengguna ${mergedUser.name} berhasil diperbarui.`, user: mergedUser };
  }

  public deleteUser(id: string): { success: boolean; message: string } {
    if (this.state.currentUser.id === id) {
      return { success: false, message: 'Tidak dapat menghapus akun yang sedang aktif digunakan login.' };
    }
    const target = this.state.users.find((u) => u.id === id);
    if (!target) return { success: false, message: 'Pengguna tidak ditemukan.' };
    this.state.users = this.state.users.filter((u) => u.id !== id);
    this.logAudit('DELETE_USER', 'Manajemen Pengguna', id, `Pengguna ${target.name} (${target.role}) dihapus`);
    this.saveState();
    return { success: true, message: `Pengguna ${target.name} berhasil dihapus.` };
  }

  public resetUserPassword(id: string, newPassword?: string): { success: boolean; message: string; password?: string } {
    const user = this.state.users.find((u) => u.id === id);
    if (!user) return { success: false, message: 'Pengguna tidak ditemukan.' };

    const trimmed = safeString(newPassword);
    if (newPassword !== undefined && trimmed.length < 6) {
      return { success: false, message: 'Kata sandi baru minimal harus 6 karakter.' };
    }

    const generatedPassword = trimmed || `Gizi${Math.floor(1000 + Math.random() * 9000)}!`;
    user.password = generatedPassword;
    if (this.state.currentUser.id === id) {
      this.state.currentUser = { ...this.state.currentUser, password: generatedPassword };
    }
    this.logAudit('RESET_PASSWORD', 'Manajemen Pengguna', id, `Password pengguna ${user.name} direset`);
    this.saveState();
    return { success: true, message: `Password pengguna ${user.name} berhasil direset.`, password: generatedPassword };
  }

  // --- Audit Logging ---
  public logAudit(action: string, module: string, referenceId: string, details: string) {
    const log: AuditLogEntry = {
      id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      userId: this.state.currentUser.id,
      userName: this.state.currentUser.name,
      userRole: this.state.currentUser.role,
      action,
      module,
      referenceId,
      details,
    };
    this.state.auditLogs = [log, ...this.state.auditLogs];
    this.saveState();
  }

  public getAuditLogs(): AuditLogEntry[] {
    return [...this.state.auditLogs];
  }

  // --- Patient Management ---
  public getPatients(): Patient[] {
    return [...this.state.patients];
  }

  public getPatientById(id: string): Patient | undefined {
    return this.state.patients.find((p) => p.id === id);
  }

  public getOrdersForPatient(patientId: string): MealOrder[] {
    return this.state.orders.filter((o) => o.patientId === patientId);
  }

  public getPatientMealFrequencySummary(patientId: string) {
    const orders = this.getOrdersForPatient(patientId).filter(
      (o) => o.status !== 'CANCELLED' && o.status !== 'REJECTED'
    );
    let sarapanCount = 0;
    let siangCount = 0;
    let malamCount = 0;
    let servedCount = 0;
    let totalCost = 0;
    let comstockSum = 0;
    let comstockEvaluatedCount = 0;

    orders.forEach((o) => {
      const isServed = ['DELIVERED_TO_PATIENT', 'CONSUMPTION_RECORDED', 'COMPLETED'].includes(o.status);
      if (isServed) servedCount += (o.billedPortionCount || o.portionCount || 1);

      const schedules: MealSchedule[] = (o.selectedSchedules && o.selectedSchedules.length > 0)
        ? o.selectedSchedules
        : (o.schedule ? [o.schedule] : ['SIANG']);

      const portion = o.billedPortionCount || o.portionCount || 1;
      let orderCost = 0;
      schedules.forEach((sch) => {
        const schTariff = this.getScheduleTariff(sch);
        if (sch === 'SARAPAN') {
          sarapanCount += portion;
        } else if (sch === 'SIANG') {
          siangCount += portion;
        } else if (sch === 'MALAM') {
          malamCount += portion;
        }
        orderCost += schTariff * portion;
      });

      totalCost += (o.finalBilledAmount && o.finalBilledAmount > 0) ? o.finalBilledAmount : (o.totalEstimatedPrice || orderCost);

      if (o.leftoverAssessment && o.leftoverAssessment.consumptionPercentage !== undefined) {
        comstockSum += o.leftoverAssessment.consumptionPercentage;
        comstockEvaluatedCount++;
      }
    });

    const avgConsumptionPercentage = comstockEvaluatedCount > 0 ? Math.round(comstockSum / comstockEvaluatedCount) : 100;

    return {
      totalOrders: orders.length,
      servedCount,
      sarapanCount,
      siangCount,
      malamCount,
      totalCost,
      avgConsumptionPercentage,
      orders,
    };
  }

  public addPatient(patientData: Omit<Patient, 'id'>): Patient {
    const newPatient: Patient = {
      ...patientData,
      id: `PAT-${Date.now().toString().slice(-4)}`,
    };
    this.state.patients.push(newPatient);
    this.logAudit('CREATE_PATIENT', 'Data Pasien Rawat Inap', newPatient.mrn, `Pendaftaran pasien baru: ${newPatient.name} (${newPatient.mrn}) di ${newPatient.room} ${newPatient.bed}`);
    this.saveState();
    return newPatient;
  }

  public updatePatient(patient: Patient) {
    const idx = this.state.patients.findIndex((p) => p.id === patient.id);
    if (idx !== -1) {
      this.state.patients[idx] = patient;
      this.logAudit('UPDATE_PATIENT', 'Data Pasien Rawat Inap', patient.mrn, `Pembaruan data pasien: ${patient.name}`);
      this.saveState();
    }
  }

  /**
   * Ahli gizi atau dokter memulangkan pasien rawat inap
   * Otomatis membatalkan pesanan makanan yang belum terdistribusi ke pasien
   */
  public dischargePatient(params: {
    patientId: string;
    dischargedBy: string;
    dischargeNotes?: string;
    dischargeDate?: string;
  }): { success: boolean; message: string; cancelledOrdersCount: number } {
    const patient = this.state.patients.find((p) => p.id === params.patientId);
    if (!patient) {
      return { success: false, message: 'Data pasien tidak ditemukan.', cancelledOrdersCount: 0 };
    }

    const todayJakarta = params.dischargeDate || new Date().toISOString().split('T')[0];
    const nowIso = new Date().toISOString();

    patient.status = 'DISCHARGED';
    patient.dischargeDate = todayJakarta;
    patient.dischargedAt = nowIso;
    patient.dischargedBy = params.dischargedBy;
    patient.dischargeNotes = params.dischargeNotes || 'Pasien dinyatakan sembuh / diizinkan rawat jalan.';

    // Cancel unserved pending meal orders for this patient
    const cancellableStatuses = [
      'DRAFT',
      'SUBMITTED',
      'NUTRITION_REVIEW',
      'NUTRITION_APPROVED',
      'SENT_TO_PROVIDER',
      'PROVIDER_ACCEPTED',
      'FOOD_PREPARATION',
      'READY_TO_DELIVER',
    ];

    let cancelledCount = 0;
    this.state.orders.forEach((o) => {
      if (o.patientId === patient.id && cancellableStatuses.includes(o.status)) {
        o.status = 'CANCELLED';
        o.cancellationReason = `[PASIEN PULANG] Dihentikan oleh ${params.dischargedBy}. Catatan: ${params.dischargeNotes || 'Pasien telah pulang'}`;
        o.billingStatus = 'TIDAK_DAPAT_DITAGIHKAN';
        if (!Array.isArray(o.statusHistory)) o.statusHistory = [];
        o.statusHistory.push({
          status: 'CANCELLED',
          timestamp: nowIso,
          changedBy: params.dischargedBy,
          role: 'AHLI_GIZI',
          reasonOrNotes: o.cancellationReason,
        });
        cancelledCount++;
      }
    });

    this.logAudit(
      'DISCHARGE_PATIENT',
      'Data Pasien Rawat Inap',
      patient.mrn,
      `Pasien ${patient.name} (${patient.mrn}) dipulangkan oleh ${params.dischargedBy}. ${cancelledCount} order makanan yang belum tersaji otomatis dibatalkan.`
    );

    this.saveState();
    return {
      success: true,
      message: `Pasien ${patient.name} berhasil diberi status PULANG. ${cancelledCount} pesanan makanan yang belum tersaji otomatis dibatalkan.`,
      cancelledOrdersCount: cancelledCount,
    };
  }

  /**
   * Rawat kembali pasien jika ada penerimaan rawat inap ulang
   */
  public readmitPatient(params: {
    patientId: string;
    room: string;
    bed: string;
    readmittedBy: string;
    clinicalDiagnosis?: string;
  }): { success: boolean; message: string } {
    const patient = this.state.patients.find((p) => p.id === params.patientId);
    if (!patient) return { success: false, message: 'Data pasien tidak ditemukan.' };

    const todayJakarta = new Date().toISOString().split('T')[0];
    patient.status = 'ACTIVE';
    patient.room = params.room;
    patient.bed = params.bed;
    patient.admissionDate = todayJakarta;
    patient.dischargeDate = undefined;
    patient.dischargedAt = undefined;
    patient.dischargedBy = undefined;
    patient.dischargeNotes = undefined;
    if (params.clinicalDiagnosis) patient.clinicalDiagnosis = params.clinicalDiagnosis;

    this.logAudit(
      'READMIT_PATIENT',
      'Data Pasien Rawat Inap',
      patient.mrn,
      `Pasien ${patient.name} dirawat kembali oleh ${params.readmittedBy} di ${params.room} ${params.bed}`
    );

    this.saveState();
    return { success: true, message: `Pasien ${patient.name} aktif kembali di ${params.room} ${params.bed}` };
  }

  // --- Master Data ---
  public getRooms() {
    return [...this.state.rooms];
  }

  public getDietTypes(): DietType[] {
    return [...this.state.dietTypes];
  }

  public getMenus(): MenuItem[] {
    return [...this.state.menus];
  }

  public getProviders(): Provider[] {
    return [...this.state.providers];
  }

  // --- CRUD: Kamar & Tempat Tidur ---
  public addRoom(roomData: { room: string; bed: string; type?: string }): { success: boolean; message: string; room?: any } {
    const id = `RM-${Date.now().toString().slice(-4)}`;
    const newRoom = {
      id,
      room: roomData.room.trim(),
      bed: roomData.bed.trim(),
      type: roomData.type?.trim() || 'Ruang Rawat Inap',
    };
    this.state.rooms.push(newRoom);
    this.logAudit('CREATE_ROOM', 'Master Data Ruangan', id, `Kamar & bed ${newRoom.room} - ${newRoom.bed} ditambahkan`);
    this.saveState();
    return { success: true, message: `Ruangan ${newRoom.room} - ${newRoom.bed} berhasil ditambahkan`, room: newRoom };
  }

  public updateRoom(id: string, updates: { room?: string; bed?: string; type?: string }): { success: boolean; message: string } {
    const idx = this.state.rooms.findIndex((r) => r.id === id);
    if (idx === -1) return { success: false, message: 'Ruangan tidak ditemukan' };
    this.state.rooms[idx] = { ...this.state.rooms[idx], ...updates };
    this.logAudit('UPDATE_ROOM', 'Master Data Ruangan', id, `Ruangan ${this.state.rooms[idx].room} diperbarui`);
    this.saveState();
    return { success: true, message: 'Data ruangan berhasil diperbarui' };
  }

  public deleteRoom(id: string): { success: boolean; message: string } {
    const target = this.state.rooms.find((r) => r.id === id);
    if (!target) return { success: false, message: 'Ruangan tidak ditemukan' };
    this.state.rooms = this.state.rooms.filter((r) => r.id !== id);
    this.logAudit('DELETE_ROOM', 'Master Data Ruangan', id, `Ruangan ${target.room} - ${target.bed} dihapus`);
    this.saveState();
    return { success: true, message: `Ruangan ${target.room} - ${target.bed} berhasil dihapus` };
  }

  // --- CRUD: Jenis Diet ---
  public addDietType(dietData: Omit<DietType, 'id'>): { success: boolean; message: string; diet?: DietType } {
    const id = `DIET-${Date.now().toString().slice(-4)}`;
    const newDiet: DietType = { id, ...dietData };
    this.state.dietTypes.push(newDiet);
    this.logAudit('CREATE_DIET', 'Master Data Diet', id, `Jenis diet baru ${newDiet.name} (${newDiet.code}) ditambahkan`);
    this.saveState();
    return { success: true, message: `Jenis diet ${newDiet.name} berhasil ditambahkan`, diet: newDiet };
  }

  public updateDietType(id: string, updates: Partial<DietType>): { success: boolean; message: string } {
    const idx = this.state.dietTypes.findIndex((d) => d.id === id);
    if (idx === -1) return { success: false, message: 'Jenis diet tidak ditemukan' };
    this.state.dietTypes[idx] = { ...this.state.dietTypes[idx], ...updates };
    this.logAudit('UPDATE_DIET', 'Master Data Diet', id, `Jenis diet ${this.state.dietTypes[idx].name} diperbarui`);
    this.saveState();
    return { success: true, message: 'Data jenis diet berhasil diperbarui' };
  }

  public deleteDietType(id: string): { success: boolean; message: string } {
    const target = this.state.dietTypes.find((d) => d.id === id);
    if (!target) return { success: false, message: 'Jenis diet tidak ditemukan' };
    this.state.dietTypes = this.state.dietTypes.filter((d) => d.id !== id);
    this.logAudit('DELETE_DIET', 'Master Data Diet', id, `Jenis diet ${target.name} dihapus`);
    this.saveState();
    return { success: true, message: `Jenis diet ${target.name} berhasil dihapus` };
  }

  // --- Tarif Dinamis Menu Makanan (Sarapan 20rb, Makan Siang 30rb, Makan Malam 30rb, dapat diupdate dari Master Menu) ---
  public getScheduleTariffs(): { SARAPAN: number; SIANG: number; MALAM: number } {
    const findPriceFromMenu = (id: string, regex: RegExp): number | null => {
      const byId = this.state.menus.find((m) => m.id === id && m.pricePerPortion > 0);
      if (byId) return Number(byId.pricePerPortion);
      const byPattern = this.state.menus.find(
        (m) => regex.test(`${m.name} ${m.code}`) && m.pricePerPortion > 0
      );
      return byPattern ? Number(byPattern.pricePerPortion) : null;
    };

    const findPriceFromSchedule = (schId: 'SARAPAN' | 'SIANG' | 'MALAM'): number | null => {
      const found = this.state.settings?.defaultSchedules?.find((s) => s.id === schId);
      return found && Number(found.price) > 0 ? Number(found.price) : null;
    };

    return {
      SARAPAN: findPriceFromMenu('MN-SARAPAN', /sarapan|pagi/i) ?? findPriceFromSchedule('SARAPAN') ?? 20000,
      SIANG: findPriceFromMenu('MN-SIANG', /siang/i) ?? findPriceFromSchedule('SIANG') ?? 30000,
      MALAM: findPriceFromMenu('MN-MALAM', /malam/i) ?? findPriceFromSchedule('MALAM') ?? 30000,
    };
  }

  public getScheduleTariff(schedule: MealSchedule): number {
    const tariffs = this.getScheduleTariffs();
    if (schedule === 'SARAPAN') return tariffs.SARAPAN;
    if (schedule === 'SIANG') return tariffs.SIANG;
    if (schedule === 'MALAM') return tariffs.MALAM;
    return tariffs.SARAPAN;
  }

  public getMenuForSchedule(schedule: MealSchedule): MenuItem | undefined {
    if (schedule === 'SARAPAN') {
      return (
        this.state.menus.find((m) => m.id === 'MN-SARAPAN') ||
        this.state.menus.find((m) => /sarapan|pagi/i.test(`${m.name} ${m.code}`))
      );
    }
    if (schedule === 'SIANG') {
      return (
        this.state.menus.find((m) => m.id === 'MN-SIANG') ||
        this.state.menus.find((m) => /siang/i.test(`${m.name} ${m.code}`))
      );
    }
    if (schedule === 'MALAM') {
      return (
        this.state.menus.find((m) => m.id === 'MN-MALAM') ||
        this.state.menus.find((m) => /malam/i.test(`${m.name} ${m.code}`))
      );
    }
    return undefined;
  }

  public getDefaultScheduleLabel(schedule: MealSchedule): string {
    if (schedule === 'SARAPAN') return 'Sarapan';
    if (schedule === 'SIANG') return 'Makan Siang';
    if (schedule === 'MALAM') return 'Makan Malam';
    return 'Selingan Sore';
  }

  private syncScheduleTariffsFromMenus() {
    const tariffs = this.getScheduleTariffs();
    const baseSchedules =
      Array.isArray(this.state.settings.defaultSchedules) && this.state.settings.defaultSchedules.length > 0
        ? this.state.settings.defaultSchedules
        : INITIAL_APP_SETTINGS.defaultSchedules;

    this.state.settings = {
      ...this.state.settings,
      defaultSchedules: baseSchedules.map((sch) => {
        if (sch.id === 'SARAPAN') return { ...sch, price: tariffs.SARAPAN };
        if (sch.id === 'SIANG') return { ...sch, price: tariffs.SIANG };
        if (sch.id === 'MALAM') return { ...sch, price: tariffs.MALAM };
        return sch;
      }),
    };
  }

  // --- CRUD: Menu Makanan & Tarif ---
  public addMenu(menuData: Omit<MenuItem, 'id'>): { success: boolean; message: string; menu?: MenuItem } {
    const id = `MN-${Date.now().toString().slice(-4)}`;
    const newMenu: MenuItem = { id, ...menuData };
    this.state.menus.push(newMenu);
    this.syncScheduleTariffsFromMenus();
    this.logAudit('CREATE_MENU', 'Master Data Menu', id, `Menu baru ${newMenu.name} (Rp ${newMenu.pricePerPortion.toLocaleString('id-ID')}) ditambahkan`);
    this.saveState();
    return { success: true, message: `Menu ${newMenu.name} berhasil ditambahkan dan tarif diperbarui di seluruh menu`, menu: newMenu };
  }

  public updateMenu(id: string, updates: Partial<MenuItem>): { success: boolean; message: string } {
    const idx = this.state.menus.findIndex((m) => m.id === id);
    if (idx === -1) return { success: false, message: 'Menu tidak ditemukan' };
    this.state.menus[idx] = { ...this.state.menus[idx], ...updates };
    this.syncScheduleTariffsFromMenus();
    this.logAudit(
      'UPDATE_MENU',
      'Master Data Menu',
      id,
      `Menu ${this.state.menus[idx].name} diperbarui (Tarif: Rp ${this.state.menus[idx].pricePerPortion.toLocaleString('id-ID')})`
    );
    this.saveState();
    return { success: true, message: `Data menu ${this.state.menus[idx].name} & tarif berhasil diperbarui di seluruh sistem` };
  }

  public deleteMenu(id: string): { success: boolean; message: string } {
    const target = this.state.menus.find((m) => m.id === id);
    if (!target) return { success: false, message: 'Menu tidak ditemukan' };
    this.state.menus = this.state.menus.filter((m) => m.id !== id);
    this.syncScheduleTariffsFromMenus();
    this.logAudit('DELETE_MENU', 'Master Data Menu', id, `Menu ${target.name} dihapus`);
    this.saveState();
    return { success: true, message: `Menu ${target.name} berhasil dihapus` };
  }

  // --- CRUD: Rekanan Penyedia ---
  public addProvider(provData: Omit<Provider, 'id'>): { success: boolean; message: string; provider?: Provider } {
    const id = `PROV-${Date.now().toString().slice(-4)}`;
    const newProv: Provider = { id, ...provData };
    this.state.providers.push(newProv);
    this.logAudit('CREATE_PROVIDER', 'Master Data Penyedia', id, `Penyedia baru ${newProv.name} (${newProv.code}) ditambahkan`);
    this.saveState();
    return { success: true, message: `Penyedia ${newProv.name} berhasil ditambahkan`, provider: newProv };
  }

  public updateProvider(id: string, updates: Partial<Provider>): { success: boolean; message: string } {
    const idx = this.state.providers.findIndex((p) => p.id === id);
    if (idx === -1) return { success: false, message: 'Penyedia tidak ditemukan' };
    this.state.providers[idx] = { ...this.state.providers[idx], ...updates };
    this.logAudit('UPDATE_PROVIDER', 'Master Data Penyedia', id, `Penyedia ${this.state.providers[idx].name} diperbarui`);
    this.saveState();
    return { success: true, message: 'Data penyedia berhasil diperbarui' };
  }

  public deleteProvider(id: string): { success: boolean; message: string } {
    const target = this.state.providers.find((p) => p.id === id);
    if (!target) return { success: false, message: 'Penyedia tidak ditemukan' };
    this.state.providers = this.state.providers.filter((p) => p.id !== id);
    this.logAudit('DELETE_PROVIDER', 'Master Data Penyedia', id, `Penyedia ${target.name} dihapus`);
    this.saveState();
    return { success: true, message: `Penyedia ${target.name} berhasil dihapus` };
  }

  public getSettings(): AppSettings {
    return { ...this.state.settings };
  }

  public updateSettings(newSettings: Partial<AppSettings>) {
    this.state.settings = { ...this.state.settings, ...newSettings };
    this.logAudit('UPDATE_SETTINGS', 'Pengaturan Aplikasi', 'APP-CONFIG', 'Konfigurasi Puskesmas dan Integrasi Google Apps Script diperbarui');
    this.saveState();
  }

  // --- Meal Order Management & SOP State Machine ---
  public getOrders(): MealOrder[] {
    return [...this.state.orders];
  }

  public getOrderById(id: string): MealOrder | undefined {
    return this.state.orders.find((o) => o.id === id);
  }

  /**
   * Validasi idempotensi: cegah order dobel pasien yang sama di jadwal & tanggal yang sama
   */
  public isDuplicateOrder(patientId: string, schedule: MealSchedule, serviceDate: string, excludeOrderId?: string): boolean {
    return this.state.orders.some((o) => {
      if (excludeOrderId && o.id === excludeOrderId) return false;
      if (o.status === 'CANCELLED' || o.status === 'REJECTED') return false;
      return o.patientId === patientId && o.schedule === schedule && o.serviceDate === serviceDate;
    });
  }

  public createOrder(params: {
    serviceDate: string;
    patientId: string;
    schedule?: MealSchedule;
    portionCount?: number;
    specialClinicalNotes?: string;
    dietaryNotes?: string;
  }): { success: boolean; order?: MealOrder; message?: string } {
    const patient = this.getPatientById(params.patientId);
    if (!patient) return { success: false, message: 'Data pasien tidak ditemukan.' };

    const age = calculateAgeAtDate(patient.birthDate, params.serviceDate);
    const orderDateClean = params.serviceDate.replace(/-/g, '');
    const seq = String(this.state.orders.length + 1).padStart(3, '0');
    const orderNumber = `ORD-${orderDateClean}-${seq}`;
    const nowIso = new Date().toISOString();

    const provider = this.state.providers[0];
    const portionCount = params.portionCount || 1;
    const schedule: MealSchedule = params.schedule || 'SIANG';
    const matchedMenu = this.getMenuForSchedule(schedule);
    const unitTariff = this.getScheduleTariff(schedule);

    const newOrder: MealOrder = {
      id: orderNumber,
      orderNumber,
      createdAt: nowIso,
      serviceDate: params.serviceDate,
      schedule,
      selectedSchedules: [schedule],
      patientId: patient.id,
      patientMrn: patient.mrn,
      patientName: patient.name,
      patientAgeYears: age.years,
      patientAgeMonths: age.months,
      room: patient.room,
      bed: patient.bed,
      medicalDiagnosis: patient.clinicalDiagnosis,
      allergies: patient.foodAllergies,
      dietTypeName: params.dietaryNotes || 'Perlu Telaah Diet Gizi',
      texture: 'Biasa',
      menuId: matchedMenu?.id,
      menuName: matchedMenu?.name || this.getDefaultScheduleLabel(schedule),
      portionCount,
      pricePerPortionSnapshot: unitTariff,
      totalEstimatedPrice: unitTariff * portionCount,
      specialClinicalNotes: params.specialClinicalNotes,
      orderedByUserId: this.state.currentUser.id,
      orderedByName: this.state.currentUser.name,
      orderedByRole: this.state.currentUser.role,
      providerId: provider?.id,
      providerName: provider?.name,
      billingStatus: 'BELUM_DIREKAP',
      billedPortionCount: 0,
      finalBilledAmount: 0,
      status: 'SUBMITTED',
      statusHistory: [
        {
          status: 'DRAFT',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: this.state.currentUser.role,
          reasonOrNotes: 'Order diajukan dokter/perawat',
        },
        {
          status: 'SUBMITTED',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: this.state.currentUser.role,
          reasonOrNotes: 'Terkirim ke Instalasi Gizi',
        },
      ],
    };

    this.state.orders.unshift(newOrder);
    this.logAudit(
      'CREATE_ORDER',
      'Order Makan Pasien',
      newOrder.orderNumber,
      `Pemesanan makan pasien ${newOrder.patientName} (${newOrder.patientMrn}) oleh ${newOrder.orderedByName}. Catatan: ${params.specialClinicalNotes || '-'}`
    );
    this.saveState();
    return { success: true, order: newOrder };
  }

  /**
   * Pengiriman makanan langsung dari Dapur Katering untuk pasien rawat inap yang masih aktif dirawat
   * Sebelum dipulangkan oleh Ahli Gizi / Dokter DPJP, pasien terus berhak menerima makan (Sarapan, Siang, Malam).
   */
  public createAndShipMealByProvider(params: {
    patientId: string;
    schedule: MealSchedule;
    serviceDate?: string;
    portionCount?: number;
    courierName: string;
    notes?: string;
    menuName?: string;
  }): { success: boolean; message?: string; order?: MealOrder } {
    const patient = this.getPatientById(params.patientId);
    if (!patient) return { success: false, message: 'Data pasien tidak ditemukan.' };

    if (patient.status === 'DISCHARGED') {
      return {
        success: false,
        message: `Pasien ${patient.name} (${patient.mrn}) sudah resmi dipulangkan oleh Ahli Gizi / DPJP. Penyedia katering tidak dapat lagi mengirimkan makanan.`,
      };
    }

    const serviceDate = params.serviceDate || getTodayISODateJakarta();
    const age = calculateAgeAtDate(patient.birthDate, serviceDate);
    const orderDateClean = serviceDate.replace(/-/g, '');
    const seq = String(this.state.orders.length + 1).padStart(3, '0');
    const orderNumber = `ORD-${orderDateClean}-${seq}`;
    const nowIso = new Date().toISOString();

    const provider = this.state.providers[0];
    const portionCount = params.portionCount || 1;

    // Hitung tarif dinamis dari Master Menu Makanan & Tarif (default: Sarapan 20.000, Siang 30.000, Malam 30.000)
    const unitTariff = this.getScheduleTariff(params.schedule);
    const totalCost = unitTariff * portionCount;
    const matchedMenu = this.getMenuForSchedule(params.schedule);

    // Warisi instruksi diet & catatan ahli gizi terbaru dari order pasien bila sudah ada telaah gizi sebelumnya
    const latestReviewedOrder = this.state.orders.find(
      (o) =>
        o.patientId === patient.id &&
        o.status !== 'CANCELLED' &&
        o.status !== 'REJECTED' &&
        (o.reviewedAt || o.reviewNotes || (o.dietTypeName && o.dietTypeName !== 'Perlu Telaah Diet Gizi'))
    );

    const defaultMenu =
      params.menuName ||
      matchedMenu?.name ||
      this.getDefaultScheduleLabel(params.schedule);

    const newOrder: MealOrder = {
      id: orderNumber,
      orderNumber,
      createdAt: nowIso,
      serviceDate,
      schedule: params.schedule,
      selectedSchedules: [params.schedule],
      patientId: patient.id,
      patientMrn: patient.mrn,
      patientName: patient.name,
      patientAgeYears: age.years,
      patientAgeMonths: age.months,
      room: patient.room,
      bed: patient.bed,
      medicalDiagnosis: patient.clinicalDiagnosis,
      allergies: patient.foodAllergies,
      dietTypeName:
        latestReviewedOrder?.dietTypeName ||
        patient.dietaryRestrictions ||
        'Diet Makanan Biasa Rawat Inap',
      texture: latestReviewedOrder?.texture || 'Biasa',
      menuId: matchedMenu?.id,
      menuName: defaultMenu,
      portionCount,
      pricePerPortionSnapshot: unitTariff,
      totalEstimatedPrice: totalCost,
      specialClinicalNotes: params.notes,
      reviewNotes: latestReviewedOrder?.reviewNotes,
      reviewedByName: latestReviewedOrder?.reviewedByName,
      orderedByUserId: this.state.currentUser.id,
      orderedByName: this.state.currentUser.name || 'Dapur Penyedia Katering',
      orderedByRole: this.state.currentUser.role || 'PENYEDIA',
      providerId: provider?.id,
      providerName: provider?.name || 'CV Berkah Bahari',
      billingStatus: 'MENUNGGU_VERIFIKASI',
      billedPortionCount: portionCount,
      finalBilledAmount: totalCost,
      status: 'IN_DELIVERY',
      shippedPortionCount: portionCount,
      courierName: params.courierName,
      shippedAt: nowIso,
      statusHistory: [
        {
          status: 'FOOD_PREPARATION',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: 'PENYEDIA',
          reasonOrNotes: `Makanan ${params.schedule} dipersiapkan di dapur katering (Tarif: Rp ${unitTariff.toLocaleString('id-ID')}/porsi)`,
        },
        {
          status: 'READY_TO_DELIVER',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: 'PENYEDIA',
          reasonOrNotes: 'Makanan selesai dikemas dan siap diantar kurir',
        },
        {
          status: 'IN_DELIVERY',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: 'PENYEDIA',
          reasonOrNotes: `Kurir ${params.courierName} mengirim ${portionCount} porsi ke Puskesmas. ${params.notes || ''}`,
        },
      ],
    };

    this.state.orders.unshift(newOrder);
    this.logAudit(
      'PROVIDER_DISPATCH_MEAL',
      'Penyedia Makanan',
      newOrder.orderNumber,
      `Penyedia mengirim makanan ${params.schedule} untuk pasien ${patient.name} (${patient.mrn}) ruang ${patient.room}. Kurir: ${params.courierName}`
    );
    this.saveState();
    return { success: true, order: newOrder };
  }

  public cancelOrder(orderId: string, reason: string): { success: boolean; message?: string } {
    const order = this.getOrderById(orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const disallowedStatuses: SopStatus[] = [
      'FOOD_PREPARATION',
      'READY_TO_DELIVER',
      'IN_DELIVERY',
      'RECEIVED_BY_WAITER',
      'DISTRIBUTION_IN_PROGRESS',
      'DELIVERED_TO_PATIENT',
      'CONSUMPTION_RECORDED',
      'COMPLETED',
    ];
    if (disallowedStatuses.includes(order.status)) {
      return {
        success: false,
        message: 'Order tidak dapat dibatalkan karena makanan telah atau sedang diproses oleh penyedia. Silakan koordinasi langsung dengan ahli gizi!',
      };
    }

    const nowIso = new Date().toISOString();
    order.status = 'CANCELLED';
    order.billingStatus = 'TIDAK_DAPAT_DITAGIHKAN';
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status: 'CANCELLED',
      timestamp: nowIso,
      changedBy: this.state.currentUser.name,
      role: this.state.currentUser.role,
      reasonOrNotes: reason,
    });

    this.logAudit('CANCEL_ORDER', 'Order Makan Pasien', order.orderNumber, `Order dibatalkan. Alasan: ${reason}`);
    this.saveState();
    return { success: true };
  }

  // --- Ahli Gizi Review ---
  public reviewOrder(params: {
    orderId: string;
    decision: 'APPROVE' | 'REJECT' | 'RETURN';
    selectedSchedules?: MealSchedule[];
    menuId?: string;
    menuName?: string;
    dietTypeName?: string;
    texture?: string;
    notes?: string;
    revisionReason?: string;
    adjustedPortion?: number;
  }): { success: boolean; message?: string } {
    const order = this.getOrderById(params.orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const nowIso = new Date().toISOString();
    order.reviewedByUserId = this.state.currentUser.id;
    order.reviewedByName = this.state.currentUser.name;
    order.reviewedAt = nowIso;
    order.reviewNotes = params.notes;

    if (params.decision === 'APPROVE') {
      const schedules = params.selectedSchedules && params.selectedSchedules.length > 0
        ? params.selectedSchedules
        : [order.schedule || ('SIANG' as MealSchedule)];

      order.selectedSchedules = schedules;
      order.schedule = schedules[0]; // primary schedule

      // Tarif dinamis dari Master Menu Makanan & Tarif
      let unitPriceSum = 0;
      schedules.forEach((sch) => {
        unitPriceSum += this.getScheduleTariff(sch);
      });

      if (params.menuId) {
        order.menuId = params.menuId;
        const menuObj = this.state.menus.find((m) => m.id === params.menuId);
        if (menuObj) {
          order.menuName = menuObj.name;
          order.dietTypeName = params.dietTypeName || menuObj.dietCategoryName;
          order.texture = params.texture || menuObj.texture;
        }
      } else if (params.menuName) {
        order.menuName = params.menuName;
      }

      // Pastikan nama menu tidak bertentangan dengan jadwal yang dipilih (mis. pesan Makan Siang tapi menu tertulis "Sarapan")
      if (schedules.length === 1) {
        const primary = schedules[0];
        const currentMenuLower = (order.menuName || '').toLowerCase();
        const isMismatch =
          (primary === 'SIANG' && (currentMenuLower === 'sarapan' || currentMenuLower.includes('sarapan'))) ||
          (primary === 'MALAM' && (currentMenuLower === 'sarapan' || currentMenuLower.includes('sarapan') || currentMenuLower === 'makan siang')) ||
          (primary === 'SARAPAN' && (currentMenuLower === 'makan siang' || currentMenuLower === 'makan malam'));
        if (!order.menuName || isMismatch) {
          const matched = this.getMenuForSchedule(primary);
          order.menuId = matched?.id || order.menuId;
          order.menuName = matched?.name || this.getDefaultScheduleLabel(primary);
        }
      } else if (schedules.length > 1) {
        const currentMenuLower = (order.menuName || '').toLowerCase();
        if (currentMenuLower === 'sarapan' || currentMenuLower === 'makan siang' || currentMenuLower === 'makan malam') {
          order.menuName = schedules.map((s) => this.getDefaultScheduleLabel(s)).join(' + ');
        }
      }

      if (params.dietTypeName) order.dietTypeName = params.dietTypeName;
      if (params.texture) order.texture = params.texture;

      const portions = params.adjustedPortion || order.portionCount || 1;
      order.portionCount = portions;
      order.pricePerPortionSnapshot = unitPriceSum;
      order.totalEstimatedPrice = unitPriceSum * portions;

      order.status = 'SENT_TO_PROVIDER';
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push(
        {
          status: 'NUTRITION_APPROVED',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: this.state.currentUser.role,
          reasonOrNotes: params.notes || `Disetujui untuk: ${schedules.join(', ')} (Tarif: Rp ${unitPriceSum.toLocaleString('id-ID')})`,
        },
        {
          status: 'SENT_TO_PROVIDER',
          timestamp: nowIso,
          changedBy: this.state.currentUser.name,
          role: this.state.currentUser.role,
          reasonOrNotes: `Diteruskan ke penyedia ${order.providerName || 'Katering'}`,
        }
      );
      this.logAudit(
        'APPROVE_ORDER',
        'Persetujuan Ahli Gizi',
        order.orderNumber,
        `Order disetujui untuk ${schedules.join(', ')}. Total: Rp ${order.totalEstimatedPrice.toLocaleString('id-ID')}`
      );
    } else if (params.decision === 'RETURN') {
      order.status = 'RETURNED_FOR_REVISION';
      order.revisionReason = params.revisionReason || params.notes || 'Perlu perbaikan order';
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
        status: 'RETURNED_FOR_REVISION',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: order.revisionReason,
      });
      this.logAudit('RETURN_ORDER', 'Persetujuan Ahli Gizi', order.orderNumber, `Order dikembalikan untuk revisi: ${order.revisionReason}`);
    } else {
      order.status = 'REJECTED';
      order.billingStatus = 'TIDAK_DAPAT_DITAGIHKAN';
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
        status: 'REJECTED',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: params.notes || 'Order ditolak ahli gizi',
      });
      this.logAudit('REJECT_ORDER', 'Persetujuan Ahli Gizi', order.orderNumber, `Order ditolak oleh ahli gizi: ${params.notes}`);
    }

    this.saveState();
    return { success: true };
  }

  // --- Provider Handlers ---
  public providerRespondOrder(orderId: string, accept: boolean, rejectReason?: string): { success: boolean; message?: string } {
    const order = this.getOrderById(orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const nowIso = new Date().toISOString();
    if (accept) {
      order.status = 'PROVIDER_ACCEPTED';
      order.providerAcceptedAt = nowIso;
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
        status: 'PROVIDER_ACCEPTED',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: 'Penyedia menerima pesanan makanan',
      });
      this.logAudit('PROVIDER_ACCEPT', 'Penyedia Makanan', order.orderNumber, 'Penyedia menerima pesanan makanan');
    } else {
      order.status = 'REJECTED';
      order.providerRejectReason = rejectReason || 'Kapasitas penuh / kendala teknis';
      order.billingStatus = 'TIDAK_DAPAT_DITAGIHKAN';
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
        status: 'REJECTED',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: `Penyedia menolak: ${order.providerRejectReason}`,
      });
      this.logAudit('PROVIDER_REJECT', 'Penyedia Makanan', order.orderNumber, `Penyedia menolak pesanan: ${order.providerRejectReason}`);
    }

    this.saveState();
    return { success: true };
  }

  public providerStartPreparation(orderId: string) {
    const order = this.getOrderById(orderId);
    if (!order) return;
    const nowIso = new Date().toISOString();
    order.status = 'FOOD_PREPARATION';
    order.preparedPortionCount = order.portionCount;
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status: 'FOOD_PREPARATION',
      timestamp: nowIso,
      changedBy: this.state.currentUser.name,
      role: this.state.currentUser.role,
      reasonOrNotes: 'Makanan sedang dipersiapkan di dapur katering',
    });
    this.logAudit('PREPARATION_STARTED', 'Penyedia Makanan', order.orderNumber, 'Memulai pengolahan makanan di dapur');
    this.saveState();
  }

  public providerShipFood(params: {
    orderId: string;
    shippedPortionCount: number;
    courierName: string;
    shippedSchedule?: MealSchedule;
    notes?: string;
  }): { success: boolean; message?: string } {
    const order = this.getOrderById(params.orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const nowIso = new Date().toISOString();
    order.shippedPortionCount = params.shippedPortionCount;
    order.courierName = params.courierName;
    order.shippedAt = nowIso;
    order.status = 'IN_DELIVERY';

    // Sinkronkan jadwal makan & nama menu aktual yang dikirim penyedia agar etiket makan selalu akurat
    if (params.shippedSchedule) {
      order.schedule = params.shippedSchedule;
      const matched = this.getMenuForSchedule(params.shippedSchedule);
      const currentMenuLower = (order.menuName || '').toLowerCase();
      const isGenericOrMismatch =
        !order.menuName ||
        currentMenuLower === 'sarapan' ||
        currentMenuLower === 'makan siang' ||
        currentMenuLower === 'makan malam' ||
        currentMenuLower.includes('sarapan') ||
        currentMenuLower.includes('makan siang') ||
        currentMenuLower.includes('makan malam');
      if (isGenericOrMismatch) {
        order.menuId = matched?.id || order.menuId;
        order.menuName = matched?.name || this.getDefaultScheduleLabel(params.shippedSchedule);
      }
    }

    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push(
      {
        status: 'READY_TO_DELIVER',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: 'Makanan selesai dikemas dan siap diantar',
      },
      {
        status: 'IN_DELIVERY',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: `Kurir: ${params.courierName}. Jadwal: ${this.getDefaultScheduleLabel(order.schedule)}. Dikirim ke Puskesmas. ${params.notes || ''}`,
      }
    );

    this.logAudit('FOOD_SHIPPED', 'Penyedia Makanan', order.orderNumber, `Makanan (${this.getDefaultScheduleLabel(order.schedule)}) dikirim ke Puskesmas. Kurir: ${params.courierName}, Porsi: ${params.shippedPortionCount}`);
    this.saveState();
    return { success: true };
  }

  // --- Receiving & Handover Check ---
  public receiveAndInspectFood(params: {
    orderId: string;
    qualityChecklist: QualityCheckItem[];
    discrepancyAction: 'DITERIMA_SESUAI' | 'DITERIMA_DENGAN_CATATAN' | 'DITOLAK_MINTA_GANTI' | 'DIBATALKAN';
    discrepancyNotes?: string;
    providerSignature: DigitalSignature;
    waiterSignature: DigitalSignature;
  }): { success: boolean; message?: string } {
    const order = this.getOrderById(params.orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const nowIso = new Date().toISOString();
    const criticalFailed = params.qualityChecklist.some((item) => item.isCritical && item.result === 'TIDAK_SESUAI');

    if (criticalFailed && params.discrepancyAction === 'DITERIMA_SESUAI') {
      return {
        success: false,
        message: 'Terdapat checklist kritis yang TIDAK SESUAI (misal: label, diet, alergen, atau suhu). Makanan tidak boleh diterima tanpa catatan atau tindakan koreksi!',
      };
    }

    order.receivedByWaiterId = this.state.currentUser.id;
    order.receivedByWaiterName = this.state.currentUser.name;
    order.receivedAt = nowIso;
    order.qualityChecklist = params.qualityChecklist;
    order.checklistPassed = !criticalFailed;
    order.discrepancyAction = params.discrepancyAction;
    order.discrepancyNotes = params.discrepancyNotes;
    order.handoverProviderSignature = params.providerSignature;
    order.handoverWaiterSignature = params.waiterSignature;

    if (params.discrepancyAction === 'DITOLAK_MINTA_GANTI' || params.discrepancyAction === 'DIBATALKAN') {
      order.status = 'DELIVERY_EXCEPTION';
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
        status: 'DELIVERY_EXCEPTION',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: `Penerimaan ditolak: ${params.discrepancyNotes || 'Ketidaksesuaian mutu kritis'}`,
      });
      this.logAudit('FOOD_INSPECTION_REJECTED', 'Penerimaan Makanan', order.orderNumber, `Makanan tidak lolos inspeksi mutu. Tindakan: ${params.discrepancyAction}`);
    } else {
      order.status = 'RECEIVED_BY_WAITER';
      if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
        status: 'RECEIVED_BY_WAITER',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: `Diterima oleh pramusaji dengan status: ${params.discrepancyAction}`,
      });
      this.logAudit('FOOD_INSPECTION_PASSED', 'Penerimaan Makanan', order.orderNumber, `Makanan diterima dan ditandatangani serah terima. Tindakan: ${params.discrepancyAction}`);
    }

    this.saveState();
    return { success: true };
  }

  // --- Patient Distribution ---
  public distributeToPatient(params: {
    orderId: string;
    servedMealPhotoUrl: string;
    recipientSignature: DigitalSignature;
    distributionNotes?: string;
  }): { success: boolean; message?: string } {
    const order = this.getOrderById(params.orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const nowIso = new Date().toISOString();
    order.distributionStartedAt = order.distributionStartedAt || nowIso;
    order.deliveredToPatientAt = nowIso;
    order.servedMealPhotoUrl = params.servedMealPhotoUrl;
    order.recipientSignature = params.recipientSignature;
    order.distributionNotes = params.distributionNotes;
    order.status = 'DELIVERED_TO_PATIENT';
    
    // Default billing readiness once safely delivered
    let unitTariff = order.pricePerPortionSnapshot || 0;
    if (unitTariff <= 0) {
      const schedules = (order.selectedSchedules && order.selectedSchedules.length > 0)
        ? order.selectedSchedules
        : [order.schedule || 'SIANG'];
      unitTariff = 0;
      schedules.forEach((sch) => {
        unitTariff += this.getScheduleTariff(sch);
      });
      order.pricePerPortionSnapshot = unitTariff;
    }
    const portions = order.portionCount || 1;
    order.billedPortionCount = portions;
    order.finalBilledAmount = unitTariff * portions;
    order.billingStatus = 'MENUNGGU_VERIFIKASI';

    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push(
      {
        status: 'DISTRIBUTION_IN_PROGRESS',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: 'Membawa makanan ke ruang perawatan pasien',
      },
      {
        status: 'DELIVERED_TO_PATIENT',
        timestamp: nowIso,
        changedBy: this.state.currentUser.name,
        role: this.state.currentUser.role,
        reasonOrNotes: `Makanan tersaji ke ${order.patientName}. Diterima oleh ${params.recipientSignature.signerName} (${params.recipientSignature.signerRelation || 'Pasien'})`,
      }
    );

    this.logAudit(
      'DELIVER_TO_PATIENT',
      'Distribusi Makanan Pasien',
      order.orderNumber,
      `Penyajian makanan selesai. Foto sajian aktual dan tanda tangan penerima (${params.recipientSignature.signerName}) tersimpan.`
    );
    this.saveState();
    return { success: true };
  }

  public markEtiketPrinted(orderId: string) {
    const order = this.getOrderById(orderId);
    if (!order) return;
    order.etiketPrintedAt = new Date().toISOString();
    this.logAudit(
      'PRINT_ETIKET',
      'Distribusi Makanan Pasien',
      order.orderNumber,
      `Etiket stiker makanan dicetak untuk ditempel pada wadah pasien ${order.patientName} (${order.room} ${order.bed})`
    );
    this.saveState();
  }

  // --- Leftover Assessment (Comstock) ---
  public recordLeftoverAssessment(params: {
    orderId: string;
    consumptionCategory: 'HABIS_100' | 'SISA_SEPEREMPAT' | 'SISA_SETENGAH' | 'SISA_TIGAPEREMPAT' | 'TIDAK_DIMAKAN_0' | 'TIDAK_DAPAT_DINILAI';
    reasons: string[];
    otherReasonNotes?: string;
    leftoverPhotoUrl?: string;
    clinicalFollowupRecommendation?: string;
  }): { success: boolean; message?: string } {
    const order = this.getOrderById(params.orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const percentageMap = {
      HABIS_100: { consumed: 100, leftover: 0 },
      SISA_SEPEREMPAT: { consumed: 75, leftover: 25 },
      SISA_SETENGAH: { consumed: 50, leftover: 50 },
      SISA_TIGAPEREMPAT: { consumed: 25, leftover: 75 },
      TIDAK_DIMAKAN_0: { consumed: 0, leftover: 100 },
      TIDAK_DAPAT_DINILAI: { consumed: 0, leftover: 0 },
    };

    const perc = percentageMap[params.consumptionCategory];
    const nowIso = new Date().toISOString();

    order.leftoverAssessment = {
      assessedAt: nowIso,
      assessedByName: this.state.currentUser.name,
      consumptionCategory: params.consumptionCategory,
      consumptionPercentage: perc.consumed,
      leftoverPercentage: perc.leftover,
      reasons: params.reasons,
      otherReasonNotes: params.otherReasonNotes,
      leftoverPhotoUrl: params.leftoverPhotoUrl,
      clinicalFollowupRecommendation: params.clinicalFollowupRecommendation,
    };

    order.status = 'CONSUMPTION_RECORDED';
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status: 'CONSUMPTION_RECORDED',
      timestamp: nowIso,
      changedBy: this.state.currentUser.name,
      role: this.state.currentUser.role,
      reasonOrNotes: `Penilaian Comstock: ${params.consumptionCategory} (Konsumsi: ${perc.consumed}%). Alasan: ${params.reasons.join(', ') || '-'}`,
    });

    this.logAudit(
      'RECORD_LEFTOVERS',
      'Monitoring Sisa Makanan',
      order.orderNumber,
      `Evaluasi porsi pasien ${order.patientName}: Konsumsi ${perc.consumed}%, sisa ${perc.leftover}%. Alasan: ${params.reasons.join(', ') || 'Nafsu makan baik'}`
    );
    this.saveState();
    return { success: true };
  }

  // --- Finalize & Billing Verification ---
  public finalizeOrder(orderId: string): { success: boolean; message?: string } {
    const order = this.getOrderById(orderId);
    if (!order) return { success: false, message: 'Order tidak ditemukan' };

    const nowIso = new Date().toISOString();
    order.status = 'COMPLETED';
    order.billingStatus = 'TERVERIFIKASI';
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status: 'COMPLETED',
      timestamp: nowIso,
      changedBy: this.state.currentUser.name,
      role: this.state.currentUser.role,
      reasonOrNotes: 'Seluruh alur SOP pemberian makan dan monitoring telah lengkap',
    });

    this.logAudit('COMPLETE_ORDER_SOP', 'Persetujuan Ahli Gizi', order.orderNumber, 'Alur SOP selesai lengkap dan terverifikasi untuk tagihan bulanan');
    this.saveState();
    return { success: true };
  }

  public updateBillingAdjustment(orderId: string, billedPortionCount: number, billingNotes: string) {
    const order = this.getOrderById(orderId);
    if (!order) return;

    let unitTariff = order.pricePerPortionSnapshot || 0;
    if (unitTariff <= 0) {
      const schedules = (order.selectedSchedules && order.selectedSchedules.length > 0)
        ? order.selectedSchedules
        : [order.schedule || 'SIANG'];
      unitTariff = 0;
      schedules.forEach((sch) => {
        unitTariff += this.getScheduleTariff(sch);
      });
      order.pricePerPortionSnapshot = unitTariff;
    }
    const oldAmount = order.finalBilledAmount;
    order.billedPortionCount = billedPortionCount;
    order.finalBilledAmount = unitTariff * billedPortionCount;
    order.billingNotes = billingNotes;

    this.logAudit(
      'ADJUST_BILLING',
      'Rekap Tagihan Penyedia',
      order.orderNumber,
      `Koreksi penagihan: Porsi diubah menjadi ${billedPortionCount} porsi (Nilai: Rp ${oldAmount} -> Rp ${order.finalBilledAmount}). Alasan: ${billingNotes}`
    );
    this.saveState();
  }

  /**
   * Setujui tagihan sebagai tagihan yang sudah sesuai dengan SPJ kenyataan
   */
  public approveBillingSpj(orderId: string, notes?: string): { success: boolean; message: string } {
    const order = this.getOrderById(orderId);
    if (!order) return { success: false, message: 'Data pesanan/tagihan tidak ditemukan.' };

    const approverName = this.state.currentUser.name || 'Verifikator Tagihan';
    const nowIso = new Date().toISOString();

    order.billingStatus = 'SESUAI_SPJ_KENYATAAN';
    order.spjApprovedAt = nowIso;
    order.spjApprovedByName = approverName;
    if (notes && notes.trim()) {
      order.billingNotes = notes.trim();
    } else if (!order.billingNotes) {
      order.billingNotes = 'Disetujui sudah sesuai tagihan & SPJ kenyataan';
    }

    this.logAudit(
      'APPROVE_BILLING_SPJ',
      'Rekap Tagihan Penyedia',
      order.orderNumber,
      `Tagihan ${order.orderNumber} disetujui sudah sesuai tagihan & SPJ kenyataan oleh ${approverName}`
    );
    this.saveState();
    return { success: true, message: `Tagihan ${order.orderNumber} berhasil disetujui sudah sesuai dengan SPJ kenyataan!` };
  }

  /**
   * Setujui banyak tagihan sekaligus sebagai sesuai SPJ kenyataan
   */
  public approveAllBillingsSpj(orderIds: string[]): { success: boolean; count: number; message: string } {
    const approverName = this.state.currentUser.name || 'Verifikator Tagihan';
    const nowIso = new Date().toISOString();
    let approvedCount = 0;

    orderIds.forEach((id) => {
      const order = this.getOrderById(id);
      if (order && order.billingStatus !== 'SESUAI_SPJ_KENYATAAN') {
        order.billingStatus = 'SESUAI_SPJ_KENYATAAN';
        order.spjApprovedAt = nowIso;
        order.spjApprovedByName = approverName;
        if (!order.billingNotes) {
          order.billingNotes = 'Disetujui sudah sesuai tagihan & SPJ kenyataan';
        }
        approvedCount++;
      }
    });

    if (approvedCount > 0) {
      this.logAudit(
        'APPROVE_BILLING_SPJ_BULK',
        'Rekap Tagihan Penyedia',
        `${approvedCount} Transaksi`,
        `${approvedCount} tagihan disetujui sudah sesuai tagihan & SPJ kenyataan secara kolektif oleh ${approverName}`
      );
      this.saveState();
    }

    return {
      success: true,
      count: approvedCount,
      message: `${approvedCount} tagihan berhasil disetujui sesuai SPJ kenyataan!`,
    };
  }
}
