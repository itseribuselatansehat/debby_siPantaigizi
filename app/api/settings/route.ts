import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { DEFAULT_GAS_WEB_APP_URL } from '@/lib/initial-data';

// File path for global persistent settings across all browsers
const SETTINGS_FILE_PATH = path.join(process.cwd(), 'global-settings.json');
const DB_FILE_PATH = path.join(process.cwd(), 'global-database.json');

function loadStoredSettings() {
  const envGasUrl = (process.env.GAS_WEB_APP_URL || '').trim();
  const fallbackGasUrl = envGasUrl || DEFAULT_GAS_WEB_APP_URL;
  try {
    if (fs.existsSync(SETTINGS_FILE_PATH)) {
      const data = fs.readFileSync(SETTINGS_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        return {
          ...parsed,
          gasWebAppUrl: (String(parsed.gasWebAppUrl || '').trim() || fallbackGasUrl).trim(),
          autoSyncGas: parsed.autoSyncGas !== false,
        };
      }
    }
  } catch {
    // fallback
  }
  return { gasWebAppUrl: fallbackGasUrl, autoSyncGas: true };
}

function saveStoredSettings(settings: any) {
  try {
    fs.writeFileSync(SETTINGS_FILE_PATH, JSON.stringify(settings, null, 2), 'utf-8');
  } catch {
    // write error fallback
  }

  // Also immediately sync into global-database.json so all polling browsers get the update within 1 second
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const dbRaw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const dbParsed = JSON.parse(dbRaw);
      if (dbParsed && typeof dbParsed === 'object') {
        const nowIso = new Date().toISOString();
        dbParsed.settings = {
          ...(dbParsed.settings || {}),
          ...settings,
          updatedAt: nowIso,
        };
        dbParsed.updatedAt = nowIso;
        fs.writeFileSync(DB_FILE_PATH, JSON.stringify(dbParsed, null, 2), 'utf-8');
      }
    }
  } catch {
    // ignore
  }
}

export async function GET() {
  try {
    const settings = loadStoredSettings();
    return NextResponse.json({
      success: true,
      settings: settings || null,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || 'Gagal memuat pengaturan global' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, message: 'Data pengaturan tidak valid' },
        { status: 400 }
      );
    }

    const current = loadStoredSettings() || {};
    const nextGasUrl =
      body.gasWebAppUrl !== undefined
        ? String(body.gasWebAppUrl || '').trim() || current.gasWebAppUrl || DEFAULT_GAS_WEB_APP_URL
        : current.gasWebAppUrl || DEFAULT_GAS_WEB_APP_URL;
    const updated = {
      ...current,
      ...body,
      gasWebAppUrl: nextGasUrl,
      updatedAt: new Date().toISOString(),
    };

    saveStoredSettings(updated);

    return NextResponse.json({
      success: true,
      message: 'Pengaturan Google Apps Script & Google Sheets berhasil disimpan secara global untuk semua browser.',
      settings: updated,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || 'Gagal menyimpan pengaturan global' },
      { status: 500 }
    );
  }
}
