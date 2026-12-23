import {
  AppSettings,
  AuditLogEntry,
  DietType,
  MealOrder,
  MenuItem,
  Patient,
  Provider,
  QualityCheckItem,
  UserProfile,
} from '@/types/nutrition';

export const DEFAULT_GAS_WEB_APP_URL =
  'https://script.google.com/macros/s/AKfycbzaDgad903mMyEj1ydjwvgmeL9oPNKZh-QDb7lzHLKKx25ZLyCo9X2NZTUFKvKZWpk_0Q/exec';

export const INITIAL_APP_SETTINGS: AppSettings = {
  puskesmasName: 'Puskesmas Kepulauan Seribu Selatan',
  puskesmasRegion: 'Wilayah Pesisir & Kepulauan Seribu, DKI Jakarta',
  headOfPuskesmasName: 'dr. Ignatius Dendy Purnama',
  headOfPuskesmasNip: '198607192014031004',
  address: 'Jl. Dermaga Pelabuhan Utama No. 4, Pulau Tidung, Kepulauan Seribu',
  phone: '(021) 645-8901',
  nutritionistPhone: '6281287654321',
  providerPhone: '6281809123456',
  dkiLogoUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/eb/Coat_of_arms_of_Jakarta.svg/480px-Coat_of_arms_of_Jakarta.svg.png',
  kemenkesLogoUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/46/Kementerian_Kesehatan_Republik_Indonesia.svg/512px-Kementerian_Kesehatan_Republik_Indonesia.svg.png',
  gasWebAppUrl: DEFAULT_GAS_WEB_APP_URL,
  spreadsheetId: '',
  googleDriveFolderId: '1xsrknKxLZVC-YryvoTCbavbUkEn4EwLk',
  autoSyncGas: true,
  minFoodTempServeCelsius: 60,
  maxFoodTempServeCelsius: 75,
  defaultSchedules: [
    { id: 'SARAPAN', label: 'Sarapan Pagi (Batas Order 05:00 WIB)', price: 20000, deliveryTime: '06:30' },
    { id: 'SIANG', label: 'Makan Siang (Batas Order 11:00 WIB)', price: 30000, deliveryTime: '11:30' },
    { id: 'MALAM', label: 'Makan Malam (Batas Order 16:00 WIB)', price: 30000, deliveryTime: '17:30' },
  ],
};

export const ORDER_CUTOFF_TIMES: Record<'SARAPAN' | 'SIANG' | 'MALAM', { label: string; cutoff: string; delivery: string }> = {
  SARAPAN: { label: 'Sarapan', cutoff: '05.00', delivery: '06.30 - 07.30 WIB' },
  SIANG: { label: 'Makan Siang', cutoff: '11.00', delivery: '11.30 - 12.30 WIB' },
  MALAM: { label: 'Makan Malam', cutoff: '16.00', delivery: '17.30 - 18.30 WIB' },
};

export const UNAUTHENTICATED_SESSION_USER: UserProfile = {
  id: 'GUEST-SESSION',
  name: 'Belum Masuk (Pilih Akun Spreadsheet)',
  nipOrNik: '-',
  role: 'PERAWAT',
  email: '',
  username: '',
  status: 'ACTIVE',
  unitOrWard: 'Portal Login SI PANTAI GIZI',
};

// Daftar akun pengguna selalu bersumber dari database real Google Spreadsheet / server, tanpa akun dummy bawaan.
export const INITIAL_USERS: UserProfile[] = [];

export const INITIAL_ROOMS = [
  { id: 'RM-RANAP-LT1', room: 'Ruang Ranap Lt. 1', bed: 'Bed 01', type: 'Rawat Inap Lt. 1' },
  { id: 'RM-NIFAS-LT1', room: 'Ruang Nifas Lt. 1', bed: 'Bed 01', type: 'Ruang Nifas Lt. 1' },
  { id: 'RM-LAKI-LT2-1', room: 'Ruang Ranap Laki² lt. 2', bed: 'Bed 01', type: 'Rawat Inap Laki-laki Lt. 2' },
  { id: 'RM-LAKI-LT2-2', room: 'Ruang Ranap Laki² lt. 2', bed: 'Bed 02', type: 'Rawat Inap Laki-laki Lt. 2' },
  { id: 'RM-PEREMPUAN-LT2-1', room: 'Ruang Ranap Perempuan lt. 2', bed: 'Bed 01', type: 'Rawat Inap Perempuan Lt. 2' },
  { id: 'RM-PEREMPUAN-LT2-2', room: 'Ruang Ranap Perempuan lt. 2', bed: 'Bed 02', type: 'Rawat Inap Perempuan Lt. 2' },
  { id: 'RM-ANAK-LT2-1', room: 'Ruang Ranap Anak lt. 2', bed: 'Bed 01', type: 'Rawat Inap Anak Lt. 2' },
  { id: 'RM-ANAK-LT2-2', room: 'Ruang Ranap Anak lt. 2', bed: 'Bed 02', type: 'Rawat Inap Anak Lt. 2' },
];

export const INITIAL_PATIENTS: Patient[] = [];

export const INITIAL_DIET_TYPES: DietType[] = [
  {
    id: 'DIET-01',
    code: 'MB-TKTP',
    name: 'Diet Makanan Biasa / TKTP',
    description: 'Makanan lengkap padat gizi seimbang untuk pasien tanpa gangguan cerna berat.',
    allowedTextures: ['Biasa', 'Lunak'],
  },
  {
    id: 'DIET-02',
    code: 'RG-II',
    name: 'Diet Rendah Garam II (RG II)',
    description: 'Pengurangan natrium 600-800 mg (1/2 sdt garam dapur) untuk hipertensi dan edema.',
    allowedTextures: ['Biasa', 'Lunak'],
  },
  {
    id: 'DIET-03',
    code: 'DM-1700',
    name: 'Diet Diabetes Mellitus 1700 kkal',
    description: 'Karbohidrat kompleks berindeks glikemik rendah, jadwal dan porsi teratur.',
    allowedTextures: ['Biasa', 'Lunak'],
  },
  {
    id: 'DIET-04',
    code: 'ML-DISPEPSIA',
    name: 'Diet Makanan Lunak Lambung',
    description: 'Tekstur lembut mudah dicerna, tidak bergas, tidak asam, tidak merangsang dinding lambung.',
    allowedTextures: ['Lunak', 'Saring'],
  },
  {
    id: 'DIET-05',
    code: 'MC-CAIR',
    name: 'Diet Makanan Cair / Formula Khusus',
    description: 'Bentuk cair suspensi homogen untuk pasien dengan gangguan menelan (disfagia).',
    allowedTextures: ['Cair', 'Saring'],
  },
];

export const INITIAL_PROVIDERS: Provider[] = [
  {
    id: 'PROV-01',
    name: 'CV Berkah Bahari Boga Mandiri',
    code: 'BBB-01',
    contactPerson: 'Bpk. Mulyadi / Ibu Ratmi',
    phone: '0818-0912-3456',
    address: 'Jl. Bahari No. 12, Dermaga Barat Pulau Tidung, Kepulauan Seribu',
    contractNumber: '027/SPK-GIZI/PKM-KSS/2026',
    contractStart: '2026-01-01',
    contractEnd: '2026-12-31',
    status: 'ACTIVE',
  },
];

export const INITIAL_MENUS: MenuItem[] = [
  {
    id: 'MN-SARAPAN',
    code: 'SARAPAN-20K',
    name: 'Sarapan',
    dietCategoryId: 'DIET-01',
    dietCategoryName: 'Menu Standar Rawat Inap',
    texture: 'Lunak / Biasa',
    components: ['Menu Sarapan Pasien Rawat Inap Puskesmas (Batas Order 05.00 WIB)'],
    providerId: 'PROV-01',
    pricePerPortion: 20000,
    contractReference: '027/SPK-GIZI/PKM-KSS/2026 Sarapan',
    activeFrom: '2026-01-01',
  },
  {
    id: 'MN-SIANG',
    code: 'SIANG-30K',
    name: 'Makan Siang',
    dietCategoryId: 'DIET-01',
    dietCategoryName: 'Menu Standar Rawat Inap',
    texture: 'Lunak / Biasa',
    components: ['Menu Makan Siang Pasien Rawat Inap Puskesmas (Batas Order 11.00 WIB)'],
    providerId: 'PROV-01',
    pricePerPortion: 30000,
    contractReference: '027/SPK-GIZI/PKM-KSS/2026 Makan Siang',
    activeFrom: '2026-01-01',
  },
  {
    id: 'MN-MALAM',
    code: 'MALAM-30K',
    name: 'Makan Malam',
    dietCategoryId: 'DIET-01',
    dietCategoryName: 'Menu Standar Rawat Inap',
    texture: 'Lunak / Biasa',
    components: ['Menu Makan Malam Pasien Rawat Inap Puskesmas (Batas Order 16.00 WIB)'],
    providerId: 'PROV-01',
    pricePerPortion: 30000,
    contractReference: '027/SPK-GIZI/PKM-KSS/2026 Makan Malam',
    activeFrom: '2026-01-01',
  },
];

export const DEFAULT_QUALITY_CHECKLIST_TEMPLATE: QualityCheckItem[] = [
  {
    id: 'QC-1',
    parameterName: 'Kesesuaian Label Identitas, Nomor RM, dan Jadwal Makan',
    category: 'PORTION',
    isCritical: true,
    standardSpec: 'Label nama pasien, nomor RM, ruangan, dan jadwal makan tertera jelas dan sesuai order.',
    result: 'SESUAI',
  },
  {
    id: 'QC-2',
    parameterName: 'Ketepatan Jenis Diet dan Tekstur Makanan',
    category: 'DIET',
    isCritical: true,
    standardSpec: 'Jenis diet dan tekstur (Biasa/Lunak/Saring/Cair) persis sesuai instruksi klinis ahli gizi.',
    result: 'SESUAI',
  },
  {
    id: 'QC-3',
    parameterName: 'Pengecekan Alergi / Pantangan Bahan Khusus',
    category: 'DIET',
    isCritical: true,
    standardSpec: 'Bebas dari bahan alergen yang tercatat pada order (contoh: udang, telur, kacang).',
    result: 'SESUAI',
  },
  {
    id: 'QC-4',
    parameterName: 'Suhu Makanan Saat Tiba di Puskesmas',
    category: 'TEMPERATURE',
    isCritical: true,
    standardSpec: 'Makanan panas minimal 60°C; makanan dingin maksimal 10°C.',
    unit: '°C',
    actualMeasuredValue: '64.5',
    result: 'SESUAI',
  },
  {
    id: 'QC-5',
    parameterName: 'Kondisi Wadah, Kemasan & Higiene Sanitasi',
    category: 'PACKAGING',
    isCritical: true,
    standardSpec: 'Wadah food grade tertutup rapat, bersih, tidak retak, bebas kontaminasi serangga/debu.',
    result: 'SESUAI',
  },
  {
    id: 'QC-6',
    parameterName: 'Uji Organoleptik: Aroma, Warna & Kesegaran',
    category: 'TASTE_AROMA',
    isCritical: false,
    standardSpec: 'Aroma khas sedap masakan segar, warna cerah natural, tidak berlendir/berbau asam.',
    result: 'SESUAI',
  },
  {
    id: 'QC-7',
    parameterName: 'Ketepatan Waktu Pengiriman Sesuai Jadwal SOP',
    category: 'PORTION',
    isCritical: false,
    standardSpec: 'Tiba 30 menit sebelum jadwal pembagian makan pasien.',
    result: 'SESUAI',
  },
];

export const SAMPLE_SIGNATURES = {
  provider: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><path d="M20,60 Q50,10 90,45 T170,25" fill="none" stroke="%230f766e" stroke-width="3"/></svg>',
  waiter: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><path d="M30,50 Q70,20 120,55 T180,30" fill="none" stroke="%230284c7" stroke-width="3"/></svg>',
  patient: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><path d="M25,45 Q60,70 100,30 T175,50" fill="none" stroke="%23334155" stroke-width="3"/></svg>',
};

export const INITIAL_MEAL_ORDERS: MealOrder[] = [];

export const INITIAL_AUDIT_LOGS: AuditLogEntry[] = [];
