import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { DEFAULT_GAS_WEB_APP_URL } from '@/lib/initial-data';

const SETTINGS_FILE_PATH = path.join(process.cwd(), 'global-settings.json');
const DEFAULT_DRIVE_FOLDER_ID = '1xsrknKxLZVC-YryvoTCbavbUkEn4EwLk';
const GAS_FETCH_TIMEOUT_MS = 20000;

function getStoredGasSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE_PATH)) {
      const data = fs.readFileSync(SETTINGS_FILE_PATH, 'utf-8');
      return JSON.parse(data);
    }
  } catch {
    // fallback
  }
  return {};
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = GAS_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const stored = getStoredGasSettings();

    // Support direct gasWebAppUrl, global settings, server env, or configured default fallback
    const gasWebAppUrl = String(
      body.gasWebAppUrl ||
        stored.gasWebAppUrl ||
        process.env.GAS_WEB_APP_URL ||
        DEFAULT_GAS_WEB_APP_URL
    ).trim();
    const action = body.action;
    const payload = body.payload || {};

    // Forward drive folder parameters if uploading photo
    const folderId = body.folderId || payload.folderId || stored.googleDriveFolderId || DEFAULT_DRIVE_FOLDER_ID;
    const base64Data = body.base64Data || payload.base64Data;
    const fileName = body.fileName || payload.fileName;
    const mimeType = body.mimeType || payload.mimeType;

    if (!gasWebAppUrl || typeof gasWebAppUrl !== 'string') {
      return NextResponse.json(
        { status: 'ERROR', message: 'URL Web App Google Apps Script belum dikonfigurasi di Pengaturan Administrator.' },
        { status: 400 }
      );
    }

    if (!gasWebAppUrl.startsWith('https://script.google.com/macros/s/')) {
      return NextResponse.json(
        { status: 'ERROR', message: 'Format URL Web App Google Apps Script tidak valid. Harus diawali https://script.google.com/macros/s/...' },
        { status: 400 }
      );
    }

    // Call Google Apps Script Web App endpoint with redirect follow (GAS uses 302 redirects)
    const postPayload = {
      ...body,
      action,
      payload,
      folderId,
      base64Data,
      fileName,
      mimeType,
    };

    const gasResponse = await fetchWithTimeout(gasWebAppUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(postPayload),
      redirect: 'follow',
      cache: 'no-store',
    });

    const responseText = await gasResponse.text();
    let responseData;
    try {
      responseData = JSON.parse(responseText);
    } catch {
      responseData = { status: 'RAW_RESPONSE', text: responseText };
    }

    const gasSuccess = Boolean(gasResponse.ok && responseData?.status === 'SUCCESS');

    return NextResponse.json({
      success: true,
      gasSuccess,
      data: responseData,
      status: gasResponse.status,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        gasSuccess: false,
        status: 'ERROR',
        message: error?.name === 'AbortError'
          ? 'Koneksi ke Google Apps Script melebihi batas waktu (timeout).'
          : error?.message || 'Gagal terhubung ke Google Apps Script Web App.',
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const stored = getStoredGasSettings();
  const gasWebAppUrl = String(
    searchParams.get('url') ||
      stored.gasWebAppUrl ||
      process.env.GAS_WEB_APP_URL ||
      DEFAULT_GAS_WEB_APP_URL
  ).trim();
  const action = searchParams.get('action') || 'ping';

  if (!gasWebAppUrl) {
    return NextResponse.json({ status: 'ERROR', message: 'Parameter url diperlukan atau belum disetting' }, { status: 400 });
  }

  try {
    const separator = gasWebAppUrl.includes('?') ? '&' : '?';
    const response = await fetchWithTimeout(
      `${gasWebAppUrl}${separator}action=${encodeURIComponent(action)}`,
      {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
      }
    );

    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { status: 'RAW_RESPONSE', text };
    }
    return NextResponse.json({
      success: true,
      gasSuccess: Boolean(response.ok && data?.status === 'SUCCESS'),
      data,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        gasSuccess: false,
        status: 'ERROR',
        message: error?.name === 'AbortError'
          ? 'Koneksi ke Google Apps Script timeout.'
          : error?.message || 'Koneksi ke GAS gagal',
      },
      { status: 500 }
    );
  }
}
