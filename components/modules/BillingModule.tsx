/* eslint-disable @next/next/no-img-element */
'use client';

import React, { useState } from 'react';
import { MealOrder } from '@/types/nutrition';
import { DbStore } from '@/lib/db-store';
import { safeString } from '@/lib/data-normalizer';
import { formatJakartaDate, formatRupiah } from '@/lib/date-utils';
import {
  Receipt,
  CheckCircle,
  CheckCircle2,
  FileCheck,
  FileSpreadsheet,
  Printer,
  Edit3,
  Search,
  Filter,
  DollarSign,
  AlertCircle,
  Eye,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import {
  formatDriveOrDirectImageUrl,
  DEFAULT_DKI_LOGO,
  DEFAULT_KEMENKES_LOGO,
} from '@/lib/print-bast-service';

interface BillingModuleProps {
  orders: MealOrder[];
  onOrderUpdated: () => void;
}

export function BillingModule({ orders, onOrderUpdated }: BillingModuleProps) {
  const db = DbStore.getInstance();
  const currentUser = db.getCurrentUser();
  const isProvider = currentUser?.role === 'PENYEDIA';
  const settings = db.getSettings();
  const tariffs = db.getScheduleTariffs();
  const dkiLogo = formatDriveOrDirectImageUrl(settings.dkiLogoUrl) || DEFAULT_DKI_LOGO;
  const kemenkesLogo = formatDriveOrDirectImageUrl(settings.kemenkesLogoUrl) || DEFAULT_KEMENKES_LOGO;
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMonth, setFilterMonth] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [selectedOrderForAdjust, setSelectedOrderForAdjust] = useState<MealOrder | null>(null);
  const [adjustedPortions, setAdjustedPortions] = useState(1);
  const [adjustNotes, setAdjustNotes] = useState('');

  // Dynamic tariff helper synced with Master Menu Makanan & Tarif
  const getOrderPricing = (order: MealOrder) => {
    const schedules = (order.selectedSchedules && order.selectedSchedules.length > 0)
      ? order.selectedSchedules
      : (order.schedule ? [order.schedule] : ['SIANG']);

    const portions = order.billedPortionCount || order.portionCount || 1;

    let sarapanPortions = 0;
    let siangPortions = 0;
    let malamPortions = 0;

    schedules.forEach((s) => {
      if (s === 'SARAPAN') sarapanPortions += portions;
      else if (s === 'SIANG') siangPortions += portions;
      else if (s === 'MALAM') malamPortions += portions;
      else siangPortions += portions;
    });

    const sarapanAmount = sarapanPortions * tariffs.SARAPAN;
    const siangAmount = siangPortions * tariffs.SIANG;
    const malamAmount = malamPortions * tariffs.MALAM;
    const computedTotal = sarapanAmount + siangAmount + malamAmount;

    // Unit rate per 1 complete package of selected schedules
    const unitPrice = (schedules.includes('SARAPAN') ? tariffs.SARAPAN : 0) +
                      (schedules.includes('SIANG') ? tariffs.SIANG : 0) +
                      (schedules.includes('MALAM') ? tariffs.MALAM : 0) || tariffs.SIANG;

    const subtotal = order.finalBilledAmount && order.finalBilledAmount > 0
      ? order.finalBilledAmount
      : computedTotal;

    return {
      schedules,
      portions,
      unitPrice,
      sarapanPortions,
      siangPortions,
      malamPortions,
      sarapanAmount,
      siangAmount,
      malamAmount,
      subtotal,
    };
  };

  // Billable orders (orders that reached delivery, consumption, or completed)
  const billableOrders = orders.filter((o) => {
    if (o.status === 'CANCELLED' || o.status === 'REJECTED') return false;
    const isServiceInMonth = filterMonth === 'ALL' || o.serviceDate.startsWith(filterMonth);
    const q = safeString(searchQuery).toLowerCase();
    const matchesSearch =
      !q ||
      safeString(o.orderNumber).toLowerCase().includes(q) ||
      safeString(o.patientName).toLowerCase().includes(q) ||
      safeString(o.menuName).toLowerCase().includes(q) ||
      safeString(o.dietTypeName).toLowerCase().includes(q) ||
      safeString(o.providerName).toLowerCase().includes(q);

    const matchesStatus =
      filterStatus === 'ALL'
        ? true
        : filterStatus === 'DISETUJUI'
        ? (o.billingStatus === 'SESUAI_SPJ_KENYATAAN' || o.billingStatus === 'TERVERIFIKASI')
        : filterStatus === 'BELUM_DISETUJUI'
        ? (o.billingStatus === 'MENUNGGU_VERIFIKASI' || o.billingStatus === 'BELUM_DIREKAP' || !o.billingStatus)
        : o.billingStatus === filterStatus;

    return isServiceInMonth && matchesSearch && matchesStatus;
  });

  // Calculate totals breakdown per schedule
  const totalSarapanPortions = billableOrders.reduce((sum, o) => sum + getOrderPricing(o).sarapanPortions, 0);
  const totalSiangPortions = billableOrders.reduce((sum, o) => sum + getOrderPricing(o).siangPortions, 0);
  const totalMalamPortions = billableOrders.reduce((sum, o) => sum + getOrderPricing(o).malamPortions, 0);

  const totalSarapanAmount = totalSarapanPortions * tariffs.SARAPAN;
  const totalSiangAmount = totalSiangPortions * tariffs.SIANG;
  const totalMalamAmount = totalMalamPortions * tariffs.MALAM;

  const totalBillableAmount = billableOrders.reduce((sum, o) => sum + getOrderPricing(o).subtotal, 0);
  const totalSpjApprovedAmount = billableOrders
    .filter((o) => o.billingStatus === 'SESUAI_SPJ_KENYATAAN')
    .reduce((sum, o) => sum + getOrderPricing(o).subtotal, 0);
  const totalSpjApprovedCount = billableOrders.filter((o) => o.billingStatus === 'SESUAI_SPJ_KENYATAAN').length;
  const totalVerifiedAmount = billableOrders
    .filter((o) => o.billingStatus === 'TERVERIFIKASI' || o.billingStatus === 'SESUAI_SPJ_KENYATAAN' || o.status === 'COMPLETED')
    .reduce((sum, o) => sum + getOrderPricing(o).subtotal, 0);
  const totalPendingAmount = billableOrders
    .filter((o) => o.billingStatus === 'MENUNGGU_VERIFIKASI' || o.billingStatus === 'BELUM_DIREKAP' || !o.billingStatus)
    .reduce((sum, o) => sum + getOrderPricing(o).subtotal, 0);

  const handleApproveSpj = (order: MealOrder) => {
    if (isProvider) {
      alert('Penyedia katering tidak memiliki izin untuk mengubah atau menyetujui tagihan. Hak akses penyedia hanya melihat status.');
      return;
    }
    const res = db.approveBillingSpj(order.id);
    if (res.success) {
      onOrderUpdated();
    } else {
      alert(res.message);
    }
  };

  const handleApproveAllSpj = () => {
    if (isProvider) {
      alert('Penyedia katering tidak memiliki izin untuk menyetujui tagihan.');
      return;
    }
    const unapproved = billableOrders.filter((o) => o.billingStatus !== 'SESUAI_SPJ_KENYATAAN');
    if (unapproved.length === 0) {
      alert('Seluruh transaksi tagihan pada filter ini sudah berstatus SESUAI DENGAN SPJ KENYATAAN.');
      return;
    }

    if (
      confirm(
        `Setujui ${unapproved.length} item transaksi tagihan sebagai SUDAH SESUAI DENGAN SPJ KENYATAAN?`
      )
    ) {
      const res = db.approveAllBillingsSpj(unapproved.map((o) => o.id));
      alert(res.message);
      onOrderUpdated();
    }
  };

  const handleOpenAdjust = (order: MealOrder) => {
    if (isProvider) {
      alert('Penyedia katering tidak memiliki izin untuk mengedit atau mengoreksi tagihan. Hak akses penyedia hanya melihat status disetujui / belum disetujui.');
      return;
    }
    setSelectedOrderForAdjust(order);
    setAdjustedPortions(order.billedPortionCount || order.portionCount);
    setAdjustNotes(order.billingNotes || '');
  };

  const handleSaveAdjust = (e: React.FormEvent) => {
    e.preventDefault();
    if (isProvider) {
      alert('Aksi ditolak: Penyedia katering tidak dapat mengedit tagihan.');
      return;
    }
    if (!selectedOrderForAdjust) return;

    if (!adjustNotes.trim()) {
      alert('Alasan penyesuaian porsi/tagihan wajib dicatat untuk audit trail!');
      return;
    }

    db.updateBillingAdjustment(selectedOrderForAdjust.id, adjustedPortions, adjustNotes.trim());
    setSelectedOrderForAdjust(null);
    onOrderUpdated();
  };

  const handleVerifyAllPending = () => {
    if (isProvider) {
      alert('Penyedia katering tidak memiliki izin untuk memverifikasi tagihan.');
      return;
    }
    const pending = billableOrders.filter((o) => o.billingStatus === 'MENUNGGU_VERIFIKASI');
    if (pending.length === 0) {
      alert('Tidak ada item tagihan berstatus Menunggu Verifikasi.');
      return;
    }

    if (confirm(`Verifikasi sekaligus ${pending.length} item transaksi tagihan yang telah disajikan?`)) {
      pending.forEach((order) => {
        db.finalizeOrder(order.id);
      });
      onOrderUpdated();
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleExportCSV = () => {
    const headers = isProvider
      ? [
          'No. Order',
          'Tanggal Pelayanan',
          'Jadwal',
          'Penyedia',
          'Pasien',
          'Menu',
          'Diet/Tekstur',
          'Porsi Disetujui',
          'Porsi Tertagih',
          'Harga Satuan (Rp)',
          'Subtotal (Rp)',
          'Status Penagihan',
          'Catatan Koreksi',
        ]
      : [
          'No. Order',
          'Tanggal Pelayanan',
          'Jadwal',
          'Penyedia',
          'Pasien',
          'No. RM',
          'Menu',
          'Diet/Tekstur',
          'Porsi Disetujui',
          'Porsi Tertagih',
          'Harga Satuan (Rp)',
          'Subtotal (Rp)',
          'Status Penagihan',
          'Catatan Koreksi',
        ];

    const rows = billableOrders.map((o) => {
      const pricing = getOrderPricing(o);
      const schedules = o.selectedSchedules?.join(', ') || o.schedule;
      return isProvider
        ? [
            `"${o.orderNumber}"`,
            `"${formatJakartaDate(o.serviceDate)}"`,
            `"${schedules}"`,
            `"${o.providerName || '-'}"`,
            `"${o.patientName}"`,
            `"${o.menuName || o.dietTypeName || '-'}"`,
            `"${o.dietTypeName} (${o.texture})"`,
            o.portionCount,
            pricing.portions,
            pricing.unitPrice,
            pricing.subtotal,
            `"${o.billingStatus || 'MENUNGGU_VERIFIKASI'}"`,
            `"${o.billingNotes || '-'}"`,
          ]
        : [
            `"${o.orderNumber}"`,
            `"${formatJakartaDate(o.serviceDate)}"`,
            `"${schedules}"`,
            `"${o.providerName || '-'}"`,
            `"${o.patientName}"`,
            `"${o.patientMrn}"`,
            `"${o.menuName || o.dietTypeName || '-'}"`,
            `"${o.dietTypeName} (${o.texture})"`,
            o.portionCount,
            pricing.portions,
            pricing.unitPrice,
            pricing.subtotal,
            `"${o.billingStatus || 'MENUNGGU_VERIFIKASI'}"`,
            `"${o.billingNotes || '-'}"`,
          ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Rekap_Tagihan_Penyedia_${filterMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Receipt className="w-5 h-5 text-teal-700" />
            <span>Rekapitulasi Tagihan Penyedia Makanan</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Perhitungan porsi tersaji terverifikasi dengan snapshot harga kontrak untuk pengesahan SPJ bulanan
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportCSV}
            className="px-3 py-1.5 border border-slate-300 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <span>Unduh CSV</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="px-3 py-1.5 border border-slate-300 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Printer className="w-4 h-4 text-slate-600" />
            <span>Cetak Rekap</span>
          </button>
          {!isProvider && (
            <>
              <button
                type="button"
                onClick={handleVerifyAllPending}
                className="px-3 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors flex items-center gap-1.5"
              >
                <CheckCircle className="w-4 h-4" />
                <span>Verifikasi Semua Tertunda</span>
              </button>
              <button
                type="button"
                onClick={handleApproveAllSpj}
                className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors flex items-center gap-1.5"
                title="Setujui seluruh tagihan yang tampil sebagai tagihan yang sesuai dengan SPJ kenyataan"
              >
                <FileCheck className="w-4 h-4" />
                <span>Setujui Semua Sesuai SPJ</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Provider Read-Only Information Banner */}
      {isProvider && (
        <div className="bg-gradient-to-r from-sky-50 via-teal-50 to-emerald-50 border border-sky-200/90 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-800 shadow-xs no-print">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-sky-700 text-white flex items-center justify-center shrink-0 font-bold shadow-xs">
              <Eye className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900">Akses Rekap Tagihan Penyedia (Mode Pantau)</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-300">
                  Read-Only
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Penyedia katering hanya dapat <strong>melihat status tagihan</strong> (Disetujui atau Belum Disetujui). Hak akses koreksi porsi dan persetujuan SPJ sepenuhnya berada pada Ahli Gizi dan Administrator Puskesmas.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              <span>Status: Disetujui</span>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-amber-700" />
              <span>Status: Belum Disetujui</span>
            </span>
          </div>
        </div>
      )}

      {/* Financial Summary Breakdown per Schedule */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 no-print">
        <div className="bg-amber-50/80 p-3.5 rounded-xl border border-amber-200 shadow-sm">
          <div className="flex items-center justify-between text-amber-900 font-semibold text-xs">
            <span>Sarapan Pagi</span>
            <span className="font-mono bg-amber-200/80 text-amber-900 px-2 py-0.5 rounded text-[11px] font-bold">
              {totalSarapanPortions} Porsi
            </span>
          </div>
          <p className="text-xl font-extrabold text-amber-950 font-mono mt-1 tabular-nums">
            {formatRupiah(totalSarapanAmount)}
          </p>
          <span className="text-[10px] text-amber-700 block mt-0.5">Tarif resmi: {formatRupiah(tariffs.SARAPAN)} / porsi</span>
        </div>

        <div className="bg-teal-50/80 p-3.5 rounded-xl border border-teal-200 shadow-sm">
          <div className="flex items-center justify-between text-teal-900 font-semibold text-xs">
            <span>Makan Siang</span>
            <span className="font-mono bg-teal-200/80 text-teal-900 px-2 py-0.5 rounded text-[11px] font-bold">
              {totalSiangPortions} Porsi
            </span>
          </div>
          <p className="text-xl font-extrabold text-teal-950 font-mono mt-1 tabular-nums">
            {formatRupiah(totalSiangAmount)}
          </p>
          <span className="text-[10px] text-teal-700 block mt-0.5">Tarif resmi: {formatRupiah(tariffs.SIANG)} / porsi</span>
        </div>

        <div className="bg-indigo-50/80 p-3.5 rounded-xl border border-indigo-200 shadow-sm">
          <div className="flex items-center justify-between text-indigo-900 font-semibold text-xs">
            <span>Makan Malam</span>
            <span className="font-mono bg-indigo-200/80 text-indigo-900 px-2 py-0.5 rounded text-[11px] font-bold">
              {totalMalamPortions} Porsi
            </span>
          </div>
          <p className="text-xl font-extrabold text-indigo-950 font-mono mt-1 tabular-nums">
            {formatRupiah(totalMalamAmount)}
          </p>
          <span className="text-[10px] text-indigo-700 block mt-0.5">Tarif resmi: {formatRupiah(tariffs.MALAM)} / porsi</span>
        </div>

        <div className="bg-slate-900 p-3.5 rounded-xl text-white shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-300 font-semibold text-xs">
            <span>Total Tagihan Seluruhnya</span>
            <span className="font-mono text-teal-300 text-[11px] font-bold">
              {totalSarapanPortions + totalSiangPortions + totalMalamPortions} Porsi
            </span>
          </div>
          <p className="text-xl font-extrabold text-white font-mono mt-1 tabular-nums">
            {formatRupiah(totalBillableAmount)}
          </p>
          <span className="text-[10px] text-slate-400 block mt-0.5">Kalkulasi Sarapan + Siang + Malam</span>
        </div>
      </div>

      {/* Financial Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 no-print">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <span className="text-xs text-slate-500 block">Total Nilai Tagihan Terdata</span>
          <p className="text-2xl font-extrabold text-slate-900 font-mono mt-1 tabular-nums">
            {formatRupiah(totalBillableAmount)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">{billableOrders.length} item transaksi makan tersaji</p>
        </div>

        <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-300 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs text-emerald-900 font-bold block flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              <span>Sesuai SPJ Kenyataan</span>
            </span>
            <span className="font-mono bg-emerald-200 text-emerald-900 px-2 py-0.5 rounded text-[10px] font-extrabold">
              {totalSpjApprovedCount} Item
            </span>
          </div>
          <p className="text-2xl font-extrabold text-emerald-950 font-mono mt-1 tabular-nums">
            {formatRupiah(totalSpjApprovedAmount)}
          </p>
          <p className="text-[11px] text-emerald-700 mt-1">Telah disetujui sah sesuai SPJ kenyataan</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <span className="text-xs text-teal-700 font-medium block">Tagihan Terverifikasi</span>
          <p className="text-2xl font-extrabold text-teal-700 font-mono mt-1 tabular-nums">
            {formatRupiah(totalVerifiedAmount)}
          </p>
          <p className="text-[11px] text-teal-600 mt-1">Lengkap bukti serah terima &amp; penyajian</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <span className="text-xs text-amber-700 font-medium block">Menunggu Verifikasi Akhir</span>
          <p className="text-2xl font-extrabold text-amber-700 font-mono mt-1 tabular-nums">
            {formatRupiah(totalPendingAmount)}
          </p>
          <p className="text-[11px] text-amber-600 mt-1">Pemeriksaan bukti foto &amp; TTD pramusaji</p>
        </div>
      </div>

      {/* Filter and Month Selector */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3 no-print">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari No. Order, Pasien, Menu, atau Penyedia..."
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <select
            value={filterMonth === 'ALL' ? 'ALL' : 'CUSTOM'}
            onChange={(e) => {
              if (e.target.value === 'ALL') {
                setFilterMonth('ALL');
              } else {
                setFilterMonth(new Date().toISOString().slice(0, 7));
              }
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-700 bg-white"
          >
            <option value="ALL">Semua Periode (Semua Transaksi)</option>
            <option value="CUSTOM">Pilih Bulan Tertentu</option>
          </select>

          {filterMonth !== 'ALL' && (
            <input
              type="month"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-700 font-mono"
            />
          )}

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-700 bg-white font-medium"
          >
            {isProvider ? (
              <>
                <option value="ALL">Semua Status (Semua Tagihan)</option>
                <option value="DISETUJUI">✓ Sudah Disetujui (SPJ / Terverifikasi)</option>
                <option value="BELUM_DISETUJUI">⏳ Belum Disetujui (Menunggu Verifikasi)</option>
              </>
            ) : (
              <>
                <option value="ALL">Semua Status Tagihan</option>
                <option value="SESUAI_SPJ_KENYATAAN">Sesuai SPJ Kenyataan</option>
                <option value="MENUNGGU_VERIFIKASI">Menunggu Verifikasi</option>
                <option value="TERVERIFIKASI">Terverifikasi</option>
                <option value="BELUM_DIREKAP">Belum Direkap</option>
                <option value="TIDAK_DAPAT_DITAGIHKAN">Tidak Dapat Ditagihkan</option>
              </>
            )}
          </select>
        </div>
      </div>

      {/* Invoice Details Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Print Header Resmi Dua Logo */}
        <div className="p-4 border-b-2 border-black hidden print:block text-black">
          <div className="flex items-center justify-between gap-4 pb-2 border-b-2 border-black">
            <div className="w-16 h-16 shrink-0 flex items-center justify-center">
              <img
                src={dkiLogo}
                alt="Logo DKI"
                className="max-h-16 max-w-full object-contain"
                onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
              />
            </div>
            <div className="text-center flex-1 space-y-0.5">
              <p className="text-[11px] font-bold uppercase tracking-wide">
                PEMERINTAH PROVINSI DAERAH KHUSUS IBUKOTA JAKARTA
              </p>
              <p className="text-[11px] font-bold uppercase tracking-wide">
                DINAS KESEHATAN KABUPATEN ADMINISTRASI KEPULAUAN SERIBU
              </p>
              <h1 className="text-sm font-extrabold uppercase tracking-wider">
                PUSKESMAS KEPULAUAN SERIBU SELATAN
              </h1>
              <p className="text-[10px] text-slate-600">
                Jl. Dermaga Pelabuhan Utama No. 4, Pulau Tidung, Kepulauan Seribu · Telp/WA: (021) 645-8901
              </p>
            </div>
            <div className="w-16 h-16 shrink-0 flex items-center justify-center">
              <img
                src={kemenkesLogo}
                alt="Logo Kemenkes"
                className="max-h-16 max-w-full object-contain"
                onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
              />
            </div>
          </div>
          <div className="text-center pt-2">
            <h2 className="text-sm font-bold uppercase tracking-wider">
              REKAPITULASI TAGIHAN PEMBERIAN MAKANAN PASIEN RAWAT INAP
            </h2>
            <p className="text-xs text-slate-700">
              Periode Rekap: {filterMonth} · Dicetak pada: {formatJakartaDate(new Date().toISOString())}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">Tgl Pelayanan</th>
                <th className="py-2.5 px-3">No. Order</th>
                <th className="py-2.5 px-3">Pasien / Kamar</th>
                <th className="py-2.5 px-3">Jadwal & Menu</th>
                <th className="py-2.5 px-3 text-right">Porsi</th>
                <th className="py-2.5 px-3 text-right">Harga Satuan</th>
                <th className="py-2.5 px-3 text-right">Subtotal</th>
                <th className="py-2.5 px-3">Status Tagihan</th>
                <th className="py-2.5 px-3 text-right no-print">
                  {isProvider ? 'Status Persetujuan' : 'Aksi'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {billableOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    Tidak ada transaksi penagihan pada periode dan filter yang dipilih.
                  </td>
                </tr>
              ) : (
                billableOrders.map((order) => {
                  const pricing = getOrderPricing(order);

                  return (
                    <tr key={order.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2 px-3 font-mono text-slate-700">
                        {formatJakartaDate(order.serviceDate)}
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-teal-800">
                        {order.orderNumber}
                      </td>
                      <td className="py-2 px-3">
                        <strong className="text-slate-900 block">{order.patientName}</strong>
                        <span className="text-[10px] text-slate-500 font-mono">{order.room} ({order.bed})</span>
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-semibold text-slate-800 block truncate max-w-[170px]">
                          {order.menuName || order.dietTypeName || 'Menu Standar'}
                        </span>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {pricing.sarapanPortions > 0 && (
                            <span className="px-1.5 py-0.5 bg-amber-50 text-amber-900 border border-amber-200 rounded text-[9.5px] font-bold">
                              Sarapan {pricing.sarapanPortions}x (@{Math.round(tariffs.SARAPAN / 1000)}rb)
                            </span>
                          )}
                          {pricing.siangPortions > 0 && (
                            <span className="px-1.5 py-0.5 bg-teal-50 text-teal-900 border border-teal-200 rounded text-[9.5px] font-bold">
                              Siang {pricing.siangPortions}x (@{Math.round(tariffs.SIANG / 1000)}rb)
                            </span>
                          )}
                          {pricing.malamPortions > 0 && (
                            <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-900 border border-indigo-200 rounded text-[9.5px] font-bold">
                              Malam {pricing.malamPortions}x (@{Math.round(tariffs.MALAM / 1000)}rb)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-800">
                        {pricing.portions} porsi
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-slate-600">
                        {formatRupiah(pricing.unitPrice)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                        {formatRupiah(pricing.subtotal)}
                      </td>
                      <td className="py-2 px-3">
                        {order.billingStatus === 'SESUAI_SPJ_KENYATAAN' ? (
                          <div className="space-y-0.5">
                            <span className="px-2.5 py-1 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-300 inline-flex items-center gap-1 shadow-2xs">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>SESUAI DENGAN SPJ KENYATAAN</span>
                            </span>
                            {order.spjApprovedByName && (
                              <p className="text-[9.5px] text-emerald-800 font-medium">
                                Disetujui: {order.spjApprovedByName}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              order.billingStatus === 'TERVERIFIKASI'
                                ? 'bg-emerald-100 text-emerald-800'
                                : order.billingStatus === 'MENUNGGU_VERIFIKASI'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {order.billingStatus || 'MENUNGGU_VERIFIKASI'}
                          </span>
                        )}
                        {order.billingNotes && order.billingStatus !== 'SESUAI_SPJ_KENYATAAN' && (
                          <p className="text-[10px] text-slate-500 mt-0.5 italic truncate max-w-[120px]">
                            {order.billingNotes}
                          </p>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right no-print">
                        {isProvider ? (
                          <div className="flex items-center justify-end">
                            {order.billingStatus === 'SESUAI_SPJ_KENYATAAN' ? (
                              <span className="px-2.5 py-1 rounded text-[10.5px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-300 inline-flex items-center gap-1 shadow-2xs">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>DISETUJUI (SPJ)</span>
                              </span>
                            ) : order.billingStatus === 'TERVERIFIKASI' ? (
                              <span className="px-2.5 py-1 rounded text-[10.5px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1 shadow-2xs">
                                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>DISETUJUI</span>
                              </span>
                            ) : order.billingStatus === 'TIDAK_DAPAT_DITAGIHKAN' ? (
                              <span className="px-2.5 py-1 rounded text-[10.5px] font-bold bg-rose-50 text-rose-900 border border-rose-200 inline-flex items-center gap-1 shadow-2xs">
                                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span>TIDAK DISETUJUI</span>
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded text-[10.5px] font-bold bg-amber-50 text-amber-900 border border-amber-200 inline-flex items-center gap-1 shadow-2xs">
                                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>BELUM DISETUJUI</span>
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            {order.billingStatus === 'SESUAI_SPJ_KENYATAAN' ? (
                              <span className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded text-[10px] font-bold inline-flex items-center gap-1 shadow-2xs">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>Sudah Sesuai SPJ</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleApproveSpj(order)}
                                className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-[11px] font-bold shadow-xs transition-all inline-flex items-center gap-1 hover:scale-[1.02] active:scale-[0.98]"
                                title="Setujui tagihan ini sudah sesuai dengan SPJ kenyataan"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-100" />
                                <span>Setujui Sesuai SPJ</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenAdjust(order)}
                              className="px-2 py-1 text-slate-600 hover:text-teal-800 hover:bg-slate-100 rounded text-xs inline-flex items-center gap-1 transition-colors border border-slate-200"
                              title="Koreksi Porsi / Catatan Penagihan"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Koreksi</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100/70 border-t-2 border-slate-300 font-bold text-xs text-slate-900">
                <td colSpan={6} className="py-3 px-3 text-right">
                  TOTAL REKAPITULASI TAGIHAN BULANAN:
                </td>
                <td className="py-3 px-3 text-right font-mono text-sm text-teal-900">
                  {formatRupiah(totalBillableAmount)}
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Printable Signature Footer */}
        <div className="p-8 hidden print:grid grid-cols-2 text-center text-xs text-black border-t-2 border-black mt-4">
          <div>
            <p>Mengetahui &amp; Menyetujui,</p>
            <p className="font-semibold">Kepala Puskesmas Kepulauan Seribu Selatan</p>
            <div className="h-16"></div>
            <p className="font-bold underline">{settings.headOfPuskesmasName || 'dr. Ignatius Dendy Purnama'}</p>
            <p className="text-[11px]">NIP. {settings.headOfPuskesmasNip || '198607192014031004'}</p>
          </div>
          <div>
            <p>Kepulauan Seribu, {formatJakartaDate(new Date())}</p>
            <p className="font-semibold">Petugas Verifikasi Tagihan / Ahli Gizi</p>
            <div className="h-16"></div>
            {(() => {
              const giziSigner =
                currentUser?.role === 'AHLI_GIZI'
                  ? currentUser
                  : db.getUsers().find((u) => u.role === 'AHLI_GIZI' && u.status !== 'INACTIVE');
              return (
                <>
                  <p className="font-bold underline">{giziSigner?.name || 'Petugas Ahli Gizi Puskesmas'}</p>
                  <p className="text-[11px]">NIP. {giziSigner?.nipOrNik || '-'}</p>
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Modal: Adjust Billing & Portions with Audit Trail (Khusus Ahli Gizi & Admin) */}
      {!isProvider && selectedOrderForAdjust && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-in fade-in-50 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-slate-900 flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-teal-700" />
                <span>Koreksi Penagihan Porsi Transaksi</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedOrderForAdjust(null)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg space-y-1">
              <p>No. Order: <strong className="font-mono">{selectedOrderForAdjust.orderNumber}</strong></p>
              <p>Pasien: <strong>{selectedOrderForAdjust.patientName}</strong></p>
              <p>
                Harga per Porsi Snapshot:{' '}
                <strong className="font-mono">
                  {formatRupiah(selectedOrderForAdjust.pricePerPortionSnapshot || getOrderPricing(selectedOrderForAdjust).unitPrice)}
                </strong>
              </p>
            </div>

            <form onSubmit={handleSaveAdjust} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jumlah Porsi yang Sah Ditagihkan *</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={adjustedPortions}
                  onChange={(e) => setAdjustedPortions(parseInt(e.target.value) || 0)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono text-xs"
                  required
                />
                <p className="text-[11px] text-teal-800 font-semibold mt-1">
                  Total Nilai Baru: {formatRupiah((selectedOrderForAdjust.pricePerPortionSnapshot || getOrderPricing(selectedOrderForAdjust).unitPrice) * adjustedPortions)}
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Alasan Koreksi / Dasar SPJ (Wajib untuk Audit Trail) *
                </label>
                <textarea
                  rows={2}
                  value={adjustNotes}
                  onChange={(e) => setAdjustNotes(e.target.value)}
                  placeholder="Contoh: Koreksi porsi kedua diganti snack sesuai berita acara serah terima..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedOrderForAdjust(null)}
                  className="px-3 py-1.5 border border-slate-200 text-slate-600 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-semibold shadow-sm transition-colors"
                >
                  Simpan Koreksi & Catat Log
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
