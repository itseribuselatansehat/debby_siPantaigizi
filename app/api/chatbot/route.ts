import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';

const DB_FILE_PATH = path.join(process.cwd(), 'global-database.json');

function getLiveDatabaseSnapshot() {
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const data = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      return JSON.parse(data);
    }
  } catch (err) {
    console.warn('Gagal membaca database snapshot:', err);
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { message, history } = body;

    if (!message || typeof message !== 'string') {
      return NextResponse.json(
        { success: false, reply: 'Silakan ajukan pertanyaan seputar data aplikasi SI PANTAI GIZI.' },
        { status: 400 }
      );
    }

    const lowerQuery = message.toLowerCase();

    // 1. FILTER PRIVASI KETAT: Periksa jika ada indikasi menanyakan NIK, Nama Pasien, No RM, atau Diagnosa Medis
    const isAskingPatientIdentity =
      lowerQuery.includes('nik') ||
      lowerQuery.includes('ktp') ||
      lowerQuery.includes('no rm') ||
      lowerQuery.includes('nomor rm') ||
      lowerQuery.includes('rekam medis') ||
      lowerQuery.includes('nama pasien') ||
      lowerQuery.includes('siapa pasien') ||
      lowerQuery.includes('nama lengkap pasien') ||
      lowerQuery.includes('identitas pasien') ||
      lowerQuery.includes('diagnosa') ||
      lowerQuery.includes('diagnosis') ||
      lowerQuery.includes('penyakit pasien') ||
      lowerQuery.includes('sakit apa');

    if (isAskingPatientIdentity) {
      return NextResponse.json({
        success: true,
        reply:
          'Mohon maaf, sesuai kebijakan privasi dan Undang-Undang Perlindungan Data Pribadi serta Standar Rekam Medis Pasien, saya **TIDAK DAPAT** memberikan informasi mengenai **NIK, No. RM, Nama Pasien, maupun Diagnosa Medis Pasien**.\n\nSaya dapat membantu Anda memberikan data agregat lainnya seperti **jumlah pasien rawat inap, total dan rincian tagihan, kapasitas kamar, tarif porsi, batas waktu order, jadwal distribusi makanan, maupun statistik sisa makan Comstock**.',
        isPrivacyRefusal: true,
      });
    }

    // 2. Ambil snapshot data operasional real dari database server
    const db = getLiveDatabaseSnapshot() || {};
    const patients = Array.isArray(db.patients) ? db.patients : [];
    const orders = Array.isArray(db.orders) ? db.orders : [];
    const rooms = Array.isArray(db.rooms) ? db.rooms : [];
    const menus = Array.isArray(db.menus) ? db.menus : [];
    const providers = Array.isArray(db.providers) ? db.providers : [];
    const settings = db.settings || {};

    // Tarif dinamis dari settings / menus (default 20rb / 30rb / 30rb)
    const defaultSchedules = Array.isArray(settings.defaultSchedules) ? settings.defaultSchedules : [];
    const getScheduleSettingPrice = (id: string) =>
      Number(defaultSchedules.find((s: any) => s?.id === id)?.price) || 0;
    const sarapanMenu = menus.find((m: any) => m.mealSchedule === 'SARAPAN' || String(m.name || '').toLowerCase().includes('sarapan'));
    const siangMenu = menus.find((m: any) => m.mealSchedule === 'SIANG' || String(m.name || '').toLowerCase().includes('siang'));
    const malamMenu = menus.find((m: any) => m.mealSchedule === 'MALAM' || String(m.name || '').toLowerCase().includes('malam'));
    const sarapanTariff = Number(sarapanMenu?.pricePerPortion) || getScheduleSettingPrice('SARAPAN') || 20000;
    const siangTariff = Number(siangMenu?.pricePerPortion) || getScheduleSettingPrice('SIANG') || 30000;
    const malamTariff = Number(malamMenu?.pricePerPortion) || getScheduleSettingPrice('MALAM') || 30000;

    // Hitung statistik agregat (TANPA NIK, NAMA, ATAU DIAGNOSA)
    const totalPatients = patients.length;
    const activeInpatients = patients.filter((p: any) => p.status !== 'DISCHARGED' && p.status !== 'PULANG').length;
    const dischargedPatients = patients.filter((p: any) => p.status === 'DISCHARGED' || p.status === 'PULANG').length;

    // Hitung total tagihan
    const billableOrders = orders.filter((o: any) => o.status !== 'CANCELLED' && o.status !== 'REJECTED');
    const totalBilledAmount = billableOrders.reduce(
      (sum: number, o: any) => sum + (Number(o.finalBilledAmount) || Number(o.totalEstimatedPrice) || Number(o.price) || 0),
      0
    );
    const completedOrders = orders.filter((o: any) =>
      ['DELIVERED_TO_PATIENT', 'CONSUMPTION_RECORDED', 'COMPLETED'].includes(o.status)
    ).length;
    const pendingOrders = orders.filter(
      (o: any) => !['DELIVERED_TO_PATIENT', 'CONSUMPTION_RECORDED', 'COMPLETED', 'CANCELLED', 'REJECTED'].includes(o.status)
    ).length;
    const cancelledOrders = orders.filter((o: any) => o.status === 'CANCELLED').length;

    // Rincian per jadwal makan
    const breakfastOrders = billableOrders.filter(
      (o: any) => o.schedule === 'SARAPAN' || (Array.isArray(o.selectedSchedules) && o.selectedSchedules.includes('SARAPAN'))
    ).length;
    const lunchOrders = billableOrders.filter(
      (o: any) => o.schedule === 'SIANG' || (Array.isArray(o.selectedSchedules) && o.selectedSchedules.includes('SIANG'))
    ).length;
    const dinnerOrders = billableOrders.filter(
      (o: any) => o.schedule === 'MALAM' || (Array.isArray(o.selectedSchedules) && o.selectedSchedules.includes('MALAM'))
    ).length;

    // Rincian kamar
    const totalRooms = rooms.length || 8;
    const occupiedRooms = new Set(
      patients
        .filter((p: any) => p.status !== 'DISCHARGED' && p.status !== 'PULANG')
        .map((p: any) => `${p.room || ''} ${p.bed || ''}`.trim())
        .filter(Boolean)
    ).size;

    const roomListText = rooms.length > 0
      ? rooms.map((r: any) => `- ${r.room || r.roomName || 'Ruang Ranap'} (${r.bed || r.bedNumber || 'Bed 01'})`).join('\n')
      : `- Ruang Ranap Lt. 1 (Bed 01)\n- Ruang Nifas Lt. 1 (Bed 01)\n- Ruang Ranap Laki² lt. 2 (Bed 01 & Bed 02)\n- Ruang Ranap Perempuan lt. 2 (Bed 01 & Bed 02)\n- Ruang Ranap Anak lt. 2 (Bed 01 & Bed 02)`;

    // Susun Ringkasan Data Aman (Privasi Sanitized)
    const sanitizedContext = `
[DATA OPERASIONAL REAL APLIKASI SI PANTAI GIZI - PUSKESMAS KEPULAUAN SERIBU SELATAN]
Waktu Server: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB
Kepala Puskesmas: ${settings.headOfPuskesmasName || 'dr. Ignatius Dendy Purnama'} (NIP: ${settings.headOfPuskesmasNip || '198607192014031004'})
Instansi: ${settings.puskesmasName || 'Puskesmas Kepulauan Seribu Selatan'}

1. STATISTIK PASIEN:
- Total Pasien Terdaftar: ${totalPatients} orang
- Pasien Rawat Inap Aktif: ${activeInpatients} orang
- Pasien Sudah Pulang: ${dischargedPatients} orang

2. STATISTIK TAGIHAN & PESANAN MAKAN:
- Total Nominal Tagihan Terbit: Rp ${totalBilledAmount.toLocaleString('id-ID')}
- Total Pesanan Makan Aktif: ${billableOrders.length} transaksi
- Pesanan Selesai Diterima Pasien: ${completedOrders} transaksi
- Pesanan Sedang Dalam Proses/Pengiriman: ${pendingOrders} transaksi
- Pesanan Dibatalkan: ${cancelledOrders} transaksi
- Rincian Jadwal Makan: Sarapan (${breakfastOrders}), Makan Siang (${lunchOrders}), Makan Malam (${dinnerOrders})
- Standar Tarif Kontrak Aktif: Sarapan Rp ${sarapanTariff.toLocaleString('id-ID')}, Makan Siang Rp ${siangTariff.toLocaleString('id-ID')}, Makan Malam Rp ${malamTariff.toLocaleString('id-ID')}
- Batas Waktu Pemesanan Makanan: Sarapan 05.00 WIB, Makan Siang 11.00 WIB, Makan Malam 16.00 WIB

3. KAPASITAS KAMAR & TEMPAT TIDUR (${totalRooms} Bed):
- Total Tempat Tidur Tersedia: ${totalRooms} bed
- Tempat Tidur Terisi Saat Ini: ${occupiedRooms} bed
- Tempat Tidur Kosong: ${Math.max(0, totalRooms - occupiedRooms)} bed
- Daftar Ruang Rawat Inap:
${roomListText}

4. REKANAN PENYEDIA KATERING:
${providers.map((pr: any) => `- ${pr.name} (Kontrak: ${pr.contractNumber || 'Aktif'})`).join('\n') || '- CV Berkah Bahari Boga Mandiri'}

5. INTEGRASI:
- Google Drive Folder ID: 1xsrknKxLZVC-YryvoTCbavbUkEn4EwLk
- Status Sinkronisasi: Database global persisten & auto-refresh setiap 3 detik di semua browser
`.trim();

    // 3. Gunakan Gemini API jika GEMINI_API_KEY tersedia
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const systemInstruction = `
Anda adalah "Asisten AI SI PANTAI GIZI" resmi di Puskesmas Kepulauan Seribu Selatan.
Tugas Anda adalah menjawab pertanyaan pengguna secara ramah, profesional, akurat, dan berbasis data real yang disediakan.

ATURAN PRIVASI MEDIS KETAT (DILARANG DILANGGAR):
1. DILARANG KERAS MENYEBUTKAN NIK, NAMA LENGKAP PASIEN, ATAU DIAGNOSA PENYAKIT PASIEN DALAM KEADAAN APA PUN.
2. Jika ada pertanyaan yang menyinggung nama pasien, NIK, atau diagnosa penyakit pasien, tolak dengan sopan dan jelaskan bahwa data tersebut adalah rahasia rekam medis yang dilindungi undang-undang.
3. Anda hanya boleh menjawab data agregat dan statistik seperti: jumlah pasien aktif, pasien pulang, total tagihan, rincian biaya porsi, alur distribusi makanan, kapasitas kamar/bed, dan informasi umum SOP rawat inap.
4. Gunakan format Markdown yang rapi (bullet points, bold text).

Data operasional terkini:
${sanitizedContext}
`.trim();

        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: [
            {
              role: 'user',
              parts: [{ text: message }],
            },
          ],
          config: {
            systemInstruction,
            temperature: 0.2,
          },
        });

        if (response && response.text) {
          return NextResponse.json({
            success: true,
            reply: response.text,
            source: 'GEMINI_AI',
          });
        }
      } catch (geminiError: any) {
        console.warn('Gemini API call failed, falling back to local reasoning:', geminiError?.message);
      }
    }

    // 4. Heuristic Fallback (Menjawab akurat bahkan jika offline / tanpa API Key)
    let fallbackReply = '';
    if (lowerQuery.includes('pasien')) {
      fallbackReply = `📊 **Statistik Pasien Rawat Inap SI PANTAI GIZI:**\n\n- **Pasien Rawat Inap Aktif:** ${activeInpatients} orang\n- **Pasien Sudah Pulang:** ${dischargedPatients} orang\n- **Total Pasien Terdaftar:** ${totalPatients} orang\n\n*(Catatan Privasi: Sesuai regulasi rekam medis, rincian identitas nama lengkap, NIK, No. RM, dan diagnosa pasien tidak ditampilkan).*`;
    } else if (lowerQuery.includes('tagihan') || lowerQuery.includes('biaya') || lowerQuery.includes('tarif')) {
      fallbackReply = `💰 **Informasi Tagihan & Tarif Gizi Puskesmas Kepulauan Seribu Selatan:**\n\n- **Total Nominal Tagihan:** Rp ${totalBilledAmount.toLocaleString('id-ID')}\n- **Total Pesanan Makan:** ${billableOrders.length} transaksi\n- **Pesanan Selesai Diterima Pasien:** ${completedOrders} transaksi\n- **Rincian Tarif Kontrak Aktif:**\n  1. Sarapan: **Rp ${sarapanTariff.toLocaleString('id-ID')} / porsi** (Batas order 05.00 WIB)\n  2. Makan Siang: **Rp ${siangTariff.toLocaleString('id-ID')} / porsi** (Batas order 11.00 WIB)\n  3. Makan Malam: **Rp ${malamTariff.toLocaleString('id-ID')} / porsi** (Batas order 16.00 WIB)`;
    } else if (lowerQuery.includes('kamar') || lowerQuery.includes('bed') || lowerQuery.includes('ruang')) {
      fallbackReply = `🛏️ **Kapasitas Ruang & Tempat Tidur:**\n\n- **Total Bed Tersedia:** ${totalRooms} bed\n- **Bed Terisi Saat Ini:** ${occupiedRooms} bed\n- **Bed Kosong:** ${Math.max(0, totalRooms - occupiedRooms)} bed\n\n**Daftar Ruang Rawat Inap:**\n${roomListText}`;
    } else if (lowerQuery.includes('batas') || lowerQuery.includes('waktu') || lowerQuery.includes('jadwal')) {
      fallbackReply = `⏰ **Batas Waktu Pemesanan Makanan Rawat Inap:**\n\n- **Sarapan:** 05.00 WIB\n- **Makan Siang:** 11.00 WIB\n- **Makan Malam:** 16.00 WIB`;
    } else if (lowerQuery.includes('kepala') || lowerQuery.includes('pimpinan')) {
      fallbackReply = `👤 **Pimpinan Puskesmas:**\n\nKepala Puskesmas Kepulauan Seribu Selatan saat ini adalah **${settings.headOfPuskesmasName || 'dr. Ignatius Dendy Purnama'}** (NIP. ${settings.headOfPuskesmasNip || '198607192014031004'}).`;
    } else {
      fallbackReply = `Halo! Saya **Asisten AI SI PANTAI GIZI** Puskesmas Kepulauan Seribu Selatan.\n\nBerikut ringkasan data operasional saat ini:\n- **Pasien Rawat Inap Aktif:** ${activeInpatients} orang\n- **Total Tagihan Terbit:** Rp ${totalBilledAmount.toLocaleString('id-ID')} (${billableOrders.length} pesanan)\n- **Kapasitas Bed Terisi:** ${occupiedRooms} dari ${totalRooms} bed\n- **Tarif Aktif:** Sarapan Rp ${sarapanTariff.toLocaleString('id-ID')}, Siang Rp ${siangTariff.toLocaleString('id-ID')}, Malam Rp ${malamTariff.toLocaleString('id-ID')}\n\nAnda dapat menanyakan hal lain seperti batas waktu order, statistik distribusi, porsi per kategori makan, maupun kapasitas kamar.`;
    }

    return NextResponse.json({
      success: true,
      reply: fallbackReply,
      source: 'LOCAL_ANALYTICS',
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        reply: 'Terjadi kendala saat memproses pertanyaan Anda. Silakan coba sesaat lagi.',
        error: error?.message,
      },
      { status: 500 }
    );
  }
}
