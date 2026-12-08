import {
  DietType,
  MealOrder,
  MealSchedule,
  MenuItem,
  Patient,
  Provider,
  SopStatus,
  UserProfile,
  UserRole,
} from '@/types/nutrition';

/**
 * Konversi nilai sel Spreadsheet (string, number, boolean, Date, null, undefined) menjadi string aman.
 */
export function safeString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return value.toISOString();
  }
  return String(value).trim();
}

/**
 * Konversi tanggal dari sel Spreadsheet (bisa berupa Date ISO string atau YYYY-MM-DD) menjadi YYYY-MM-DD.
 */
export function safeDateOnlyString(value: unknown): string {
  const str = safeString(value);
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Jakarta',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d);
      } catch {
        return str.slice(0, 10);
      }
    }
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(parsed);
    } catch {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return str;
}

export function safeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^\d.-]/g, '');
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function safeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => safeString(item))
      .filter((item) => item.length > 0 && item !== '-');
  }
  const str = safeString(value);
  if (!str || str === '-') return [];
  return str
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '-');
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isValidGasWebAppUrl(url: string): boolean {
  const trimmed = safeString(url);
  return (
    trimmed.startsWith('https://script.google.com/macros/s/') &&
    trimmed.length > 40
  );
}

export function normalizeUserRole(rawRole: unknown): UserRole {
  const normalized = safeString(rawRole)
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');

  if (
    normalized === 'ADMIN' ||
    normalized === 'ADMINISTRATOR' ||
    normalized === 'ADMINISTRATOR_SISTEM' ||
    normalized === 'SUPERADMIN'
  ) {
    return 'ADMIN';
  }
  if (
    normalized === 'AHLI_GIZI' ||
    normalized === 'NUTRISIONIS' ||
    normalized === 'DIETISIEN' ||
    normalized === 'GIZI' ||
    normalized === 'AHLI_GIZI_(NUTRISIONIS)'
  ) {
    return 'AHLI_GIZI';
  }
  if (normalized === 'DOKTER_PERAWAT' || normalized === 'DOKTER_&_PERAWAT') {
    return 'DOKTER_PERAWAT';
  }
  if (normalized === 'DOKTER' || normalized === 'DOKTER_DPJP' || normalized === 'DPJP') {
    return 'DOKTER';
  }
  if (normalized === 'PERAWAT' || normalized === 'PERAWAT_BANGSAL' || normalized === 'NERS') {
    return 'PERAWAT';
  }
  if (
    normalized === 'PENYEDIA' ||
    normalized === 'PENYEDIA_MAKANAN' ||
    normalized === 'KATERING' ||
    normalized === 'REKANAN'
  ) {
    return 'PENYEDIA';
  }
  if (
    normalized === 'PJLP_PRAMUSAJI' ||
    normalized === 'PJLP' ||
    normalized === 'PRAMUSAJI' ||
    normalized === 'PJLP_PRAMUSAJI_BANGSAL'
  ) {
    return 'PJLP_PRAMUSAJI';
  }

  return 'PERAWAT';
}

export function normalizeUserStatus(rawStatus: unknown): 'ACTIVE' | 'INACTIVE' {
  const normalized = safeString(rawStatus).toUpperCase();
  if (
    normalized === 'INACTIVE' ||
    normalized === 'NON-AKTIF' ||
    normalized === 'NONAKTIF' ||
    normalized === 'TIDAK AKTIF' ||
    normalized === 'TIDAK' ||
    normalized === 'FALSE' ||
    normalized === '0'
  ) {
    return 'INACTIVE';
  }
  return 'ACTIVE';
}

export function deriveSafeUsername(
  username: unknown,
  email: unknown,
  nipOrNik?: unknown,
  name?: unknown
): string {
  const u = safeString(username);
  if (u) return u;
  const e = safeString(email);
  if (e && e.includes('@')) return e.split('@')[0].trim();
  if (e) return e;
  const nip = safeString(nipOrNik);
  if (nip) return nip;
  const n = safeString(name).toLowerCase().replace(/[^a-z0-9]+/g, '.');
  return n.replace(/^\.+|\.+$/g, '');
}

/**
 * Normalisasi satu baris akun pengguna dari Google Spreadsheet / JSON agar aman dari tipe number/null/spasi.
 */
export function normalizeUserProfile(raw: any, index = 0): UserProfile | null {
  if (!raw || typeof raw !== 'object') return null;

  const name = safeString(raw.name);
  const email = safeString(raw.email);
  const usernameRaw = safeString(raw.username);
  const nipOrNik = safeString(raw.nipOrNik);

  // Abaikan baris kosong dari Google Sheets
  if (!name && !email && !usernameRaw && !nipOrNik) {
    return null;
  }

  const rawId = safeString(raw.id);
  const fallbackSlug = (usernameRaw || email || nipOrNik || `row-${index + 1}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

  const id = rawId || `USR-SHEET-${index + 1}-${fallbackSlug}`;
  const role = normalizeUserRole(raw.role);
  const username = deriveSafeUsername(usernameRaw, email, nipOrNik, name);
  const password = safeString(raw.password);
  const status = normalizeUserStatus(raw.status);
  const phoneNumber = safeString(raw.phoneNumber);
  const unitOrWard = safeString(raw.unitOrWard);
  const providerId = safeString(raw.providerId) || undefined;

  return {
    id,
    name: name || username || email || `Petugas ${index + 1}`,
    nipOrNik,
    role,
    email,
    username,
    password,
    status,
    phoneNumber,
    unitOrWard,
    providerId,
  };
}

export function normalizeUsersList(rawList: unknown): UserProfile[] {
  if (!Array.isArray(rawList)) return [];
  const seenIds = new Set<string>();
  const result: UserProfile[] = [];

  rawList.forEach((item, index) => {
    const normalized = normalizeUserProfile(item, index);
    if (!normalized) return;
    if (seenIds.has(normalized.id)) return;
    seenIds.add(normalized.id);
    result.push(normalized);
  });

  return result;
}

export function normalizePatientRecord(raw: any, index = 0): Patient | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = safeString(raw.name);
  const mrn = safeString(raw.mrn);
  if (!name && !mrn) return null;

  const rawStatus = safeString(raw.status).toUpperCase();
  const status: Patient['status'] =
    rawStatus === 'DISCHARGED' || rawStatus === 'PULANG'
      ? 'DISCHARGED'
      : rawStatus === 'TRANSFERRED'
      ? 'TRANSFERRED'
      : 'ACTIVE';

  const genderRaw = safeString(raw.gender).toUpperCase();
  const gender: 'L' | 'P' = genderRaw === 'P' || genderRaw === 'PEREMPUAN' ? 'P' : 'L';

  return {
    id: safeString(raw.id) || `PAT-SHEET-${index + 1}`,
    mrn: mrn || `RM-${index + 1}`,
    name: name || `Pasien ${index + 1}`,
    gender,
    birthDate: safeDateOnlyString(raw.birthDate) || '1980-01-01',
    room: safeString(raw.room) || 'Ruang Rawat Inap Lt. 1',
    bed: safeString(raw.bed) || 'Bed 01',
    admissionDate: safeDateOnlyString(raw.admissionDate) || safeDateOnlyString(new Date()),
    dischargeDate: safeDateOnlyString(raw.dischargeDate) || undefined,
    dischargedAt: safeString(raw.dischargedAt) || undefined,
    dischargedBy: safeString(raw.dischargedBy) || undefined,
    dischargeNotes: safeString(raw.dischargeNotes) || undefined,
    registeredByName: safeString(raw.registeredByName) || undefined,
    attendingNurseName: safeString(raw.attendingNurseName) || undefined,
    status,
    clinicalDiagnosis: safeString(raw.clinicalDiagnosis),
    foodAllergies: safeStringArray(raw.foodAllergies),
    dietaryRestrictions: safeString(raw.dietaryRestrictions),
  };
}

export function normalizeMealSchedule(raw: unknown): MealSchedule {
  const s = safeString(raw).toUpperCase();
  if (s === 'SARAPAN' || s === 'PAGI') return 'SARAPAN';
  if (s === 'MALAM') return 'MALAM';
  if (s === 'SORE') return 'SORE';
  return 'SIANG';
}

export function normalizeOrderRecord(raw: any, index = 0): MealOrder | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = safeString(raw.id);
  const orderNumber = safeString(raw.orderNumber) || id;
  const patientName = safeString(raw.patientName);
  const patientMrn = safeString(raw.patientMrn);
  if (!id && !orderNumber && !patientName) return null;

  const schedule = normalizeMealSchedule(raw.schedule);
  const selectedSchedulesRaw = Array.isArray(raw.selectedSchedules)
    ? raw.selectedSchedules.map(normalizeMealSchedule)
    : safeString(raw.selectedSchedules)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map(normalizeMealSchedule);

  const selectedSchedules: MealSchedule[] =
    selectedSchedulesRaw.length > 0 ? selectedSchedulesRaw : [schedule];

  const portionCount = Math.max(1, safeNumber(raw.portionCount, 1));
  const pricePerPortionSnapshot = safeNumber(
    raw.pricePerPortionSnapshot !== undefined ? raw.pricePerPortionSnapshot : raw.pricePerPortion,
    0
  );
  const totalEstimatedPrice = safeNumber(raw.totalEstimatedPrice, pricePerPortionSnapshot * portionCount);
  const billedPortionCount = safeNumber(raw.billedPortionCount, 0);
  const finalBilledAmount = safeNumber(raw.finalBilledAmount, 0);

  const ageYears =
    raw.patientAgeYears !== undefined
      ? safeNumber(raw.patientAgeYears, 0)
      : safeNumber(raw.patientAge, 0);

  const checklistPassed =
    typeof raw.checklistPassed === 'boolean'
      ? raw.checklistPassed
      : safeString(raw.checklistPassed).toUpperCase() === 'YA' ||
        safeString(raw.checklistPassed).toUpperCase() === 'TRUE';

  const statusHistory = Array.isArray(raw.statusHistory) ? raw.statusHistory : [];

  let leftoverAssessment = raw.leftoverAssessment;
  if (!leftoverAssessment && safeString(raw.consumptionCategory)) {
    leftoverAssessment = {
      assessedAt: safeString(raw.updatedAt) || safeString(raw.createdAt) || new Date().toISOString(),
      assessedByName: safeString(raw.reviewedByName) || 'Petugas Gizi',
      consumptionCategory: safeString(raw.consumptionCategory) as any,
      consumptionPercentage: safeNumber(raw.consumptionPercentage, 100),
      leftoverPercentage: safeNumber(raw.leftoverPercentage, 0),
      reasons: [],
    };
  }

  const rawBillingStatus = safeString(raw.billingStatus).toUpperCase();
  const billingStatus: MealOrder['billingStatus'] = (
    [
      'BELUM_DIREKAP',
      'MENUNGGU_VERIFIKASI',
      'TERVERIFIKASI',
      'DIBAYAR',
      'TIDAK_DAPAT_DITAGIHKAN',
      'SESUAI_SPJ_KENYATAAN',
    ].includes(rawBillingStatus)
      ? rawBillingStatus
      : 'BELUM_DIREKAP'
  ) as MealOrder['billingStatus'];

  return {
    ...raw,
    id: id || orderNumber || `ORD-SHEET-${index + 1}`,
    orderNumber: orderNumber || id || `ORD-SHEET-${index + 1}`,
    createdAt: safeString(raw.createdAt) || new Date().toISOString(),
    serviceDate: safeDateOnlyString(raw.serviceDate) || safeDateOnlyString(new Date()),
    schedule,
    selectedSchedules,
    patientId: safeString(raw.patientId),
    patientMrn,
    patientName,
    patientAgeYears: ageYears,
    patientAgeMonths: safeNumber(raw.patientAgeMonths, 0),
    room: safeString(raw.room),
    bed: safeString(raw.bed),
    medicalDiagnosis: safeString(raw.medicalDiagnosis),
    allergies: safeStringArray(raw.allergies),
    dietTypeName: safeString(raw.dietTypeName),
    texture: safeString(raw.texture) || 'Biasa',
    menuId: safeString(raw.menuId) || undefined,
    menuName: safeString(raw.menuName) || undefined,
    portionCount,
    pricePerPortionSnapshot,
    totalEstimatedPrice,
    orderedByUserId: safeString(raw.orderedByUserId),
    orderedByName: safeString(raw.orderedByName),
    orderedByRole: normalizeUserRole(raw.orderedByRole),
    reviewedByUserId: safeString(raw.reviewedByUserId) || undefined,
    reviewedByName: safeString(raw.reviewedByName) || undefined,
    reviewedAt: safeString(raw.reviewedAt) || undefined,
    providerId: safeString(raw.providerId) || undefined,
    providerName: safeString(raw.providerName) || undefined,
    providerAcceptedAt: safeString(raw.providerAcceptedAt) || undefined,
    shippedAt: safeString(raw.shippedAt) || undefined,
    receivedAt: safeString(raw.receivedAt) || undefined,
    checklistPassed,
    deliveredToPatientAt: safeString(raw.deliveredToPatientAt) || undefined,
    servedMealPhotoUrl: safeString(raw.servedMealPhotoUrl) || undefined,
    leftoverAssessment,
    billingStatus,
    billedPortionCount,
    finalBilledAmount,
    status: (safeString(raw.status).toUpperCase() || 'DRAFT') as SopStatus,
    statusHistory,
  };
}

export function normalizeMenuRecord(raw: any, index = 0): MenuItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = safeString(raw.name);
  const code = safeString(raw.code);
  if (!name && !code) return null;

  return {
    id: safeString(raw.id) || `MN-SHEET-${index + 1}`,
    code: code || `MN-${index + 1}`,
    name: name || code,
    dietCategoryId: safeString(raw.dietCategoryId) || 'DIET-01',
    dietCategoryName: safeString(raw.dietCategoryName) || 'Menu Standar Rawat Inap',
    texture: safeString(raw.texture) || 'Lunak / Biasa',
    components: safeStringArray(raw.components),
    providerId: safeString(raw.providerId) || 'PROV-01',
    pricePerPortion: safeNumber(raw.pricePerPortion, 0),
    contractReference: safeString(raw.contractReference),
    activeFrom: safeDateOnlyString(raw.activeFrom) || '2026-01-01',
    activeUntil: safeDateOnlyString(raw.activeUntil) || undefined,
  };
}

export function normalizeDietRecord(raw: any, index = 0): DietType | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = safeString(raw.name);
  const code = safeString(raw.code);
  if (!name && !code) return null;

  const textures = safeStringArray(raw.allowedTextures);
  return {
    id: safeString(raw.id) || `DIET-SHEET-${index + 1}`,
    code: code || `DIET-${index + 1}`,
    name: name || code,
    description: safeString(raw.description),
    allowedTextures: textures.length > 0 ? textures : ['Biasa', 'Lunak'],
  };
}

export function normalizeProviderRecord(raw: any, index = 0): Provider | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = safeString(raw.name);
  if (!name) return null;

  return {
    id: safeString(raw.id) || `PROV-SHEET-${index + 1}`,
    code: safeString(raw.code) || `PROV-0${index + 1}`,
    name,
    contactPerson: safeString(raw.contactPerson),
    phone: safeString(raw.phone),
    address: safeString(raw.address),
    contractNumber: safeString(raw.contractNumber),
    contractStart: safeDateOnlyString(raw.contractStart) || '2026-01-01',
    contractEnd: safeDateOnlyString(raw.contractEnd) || '2026-12-31',
    status: normalizeUserStatus(raw.status),
  };
}

export function normalizeRoomRecord(raw: any, index = 0): { id: string; room: string; bed: string; type: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const room = safeString(raw.room);
  const bed = safeString(raw.bed);
  if (!room && !bed) return null;

  return {
    id: safeString(raw.id) || `RM-SHEET-${index + 1}`,
    room: room || 'Ruang Rawat Inap',
    bed: bed || `Bed 0${index + 1}`,
    type: safeString(raw.type) || 'Rawat Inap Terpadu',
  };
}
