import type { AppSettings, PersonRecord, RecognitionLogEntry } from '../types/face';
import { DEFAULT_MATCH_THRESHOLD } from './faceMath';

const KEYS = {
  people: 'chehrehnegar:people:v1',
  logs: 'chehrehnegar:logs:v1',
  settings: 'chehrehnegar:settings:v1',
} as const;

export const MAX_STORED_LOGS = 150;

export const DEFAULT_SETTINGS: AppSettings = {
  threshold: DEFAULT_MATCH_THRESHOLD,
  detector: 'tiny',
  showLandmarks: true,
  mirrorCamera: true,
  autoLog: true,
};

export function loadPeople(): PersonRecord[] {
  try {
    const raw = localStorage.getItem(KEYS.people);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePeople(people: PersonRecord[]): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(KEYS.people, JSON.stringify(people));
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'حافظه محلی مرورگر پر شده است. می‌توانید چند نمونه قدیمی را حذف یا پشتیبان‌گیری کنید.',
    };
  }
}

export function loadLogs(): RecognitionLogEntry[] {
  try {
    const raw = localStorage.getItem(KEYS.logs);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLogs(logs: RecognitionLogEntry[]): void {
  try {
    localStorage.setItem(KEYS.logs, JSON.stringify(logs.slice(0, MAX_STORED_LOGS)));
  } catch {
    // Trim aggressively if quota is tight
    try {
      const compact = logs.slice(0, 40).map((entry) => ({ ...entry, thumbnail: '' }));
      localStorage.setItem(KEYS.logs, JSON.stringify(compact));
    } catch {
      // Ignore silent storage failures for non-critical history
    }
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEYS.settings);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      threshold:
        typeof parsed.threshold === 'number' && parsed.threshold >= 0.3 && parsed.threshold <= 0.75
          ? parsed.threshold
          : DEFAULT_SETTINGS.threshold,
      detector: parsed.detector === 'ssd' ? 'ssd' : 'tiny',
      showLandmarks: typeof parsed.showLandmarks === 'boolean' ? parsed.showLandmarks : true,
      mirrorCamera: typeof parsed.mirrorCamera === 'boolean' ? parsed.mirrorCamera : true,
      autoLog: typeof parsed.autoLog === 'boolean' ? parsed.autoLog : true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(KEYS.settings, JSON.stringify(settings));
  } catch {
    // Ignore storage failures for UI preferences
  }
}
