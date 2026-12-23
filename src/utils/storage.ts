import type {
  AppSettings,
  AttendanceRecord,
  PersonRecord,
  RecognitionLogEntry,
} from '../types/face';
import { DEFAULT_MATCH_THRESHOLD } from './faceMath';

const KEYS = {
  people: 'chehrehnegar:people:v1',
  logs: 'chehrehnegar:logs:v1',
  attendance: 'chehrehnegar:attendance:v1',
  settings: 'chehrehnegar:settings:v1',
} as const;

export const MAX_STORED_LOGS = 180;
export const MAX_STORED_ATTENDANCE = 2000;

export const DEFAULT_SETTINGS: AppSettings = {
  threshold: DEFAULT_MATCH_THRESHOLD,
  detector: 'ssd',
  enhancedAccuracy: true,
  showLandmarks: true,
  mirrorCamera: true,
  autoLog: true,
  attendanceMode: true,
  attendanceTriggerMode: 'punch',
  attendancePunchCooldownSeconds: 60,
  attendanceExitSeconds: 120,
  livenessEnabled: false,
  alertsEnabled: false,
  alertUnknown: true,
  speakGreeting: false,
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
    try {
      const compact = logs.slice(0, 40).map((entry) => ({ ...entry, thumbnail: '' }));
      localStorage.setItem(KEYS.logs, JSON.stringify(compact));
    } catch {
      // Ignore silent storage failures for non-critical history
    }
  }
}

export function loadAttendance(): AttendanceRecord[] {
  try {
    const raw = localStorage.getItem(KEYS.attendance);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAttendance(records: AttendanceRecord[]): void {
  try {
    localStorage.setItem(
      KEYS.attendance,
      JSON.stringify(records.slice(0, MAX_STORED_ATTENDANCE)),
    );
  } catch {
    // Ignore silent storage failures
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
      detector: parsed.detector === 'tiny' ? 'tiny' : 'ssd',
      enhancedAccuracy:
        typeof parsed.enhancedAccuracy === 'boolean'
          ? parsed.enhancedAccuracy
          : DEFAULT_SETTINGS.enhancedAccuracy,
      showLandmarks:
        typeof parsed.showLandmarks === 'boolean'
          ? parsed.showLandmarks
          : DEFAULT_SETTINGS.showLandmarks,
      mirrorCamera:
        typeof parsed.mirrorCamera === 'boolean'
          ? parsed.mirrorCamera
          : DEFAULT_SETTINGS.mirrorCamera,
      autoLog: typeof parsed.autoLog === 'boolean' ? parsed.autoLog : DEFAULT_SETTINGS.autoLog,
      attendanceMode:
        typeof parsed.attendanceMode === 'boolean'
          ? parsed.attendanceMode
          : DEFAULT_SETTINGS.attendanceMode,
      attendanceTriggerMode:
        parsed.attendanceTriggerMode === 'presence' ? 'presence' : 'punch',
      attendancePunchCooldownSeconds:
        typeof parsed.attendancePunchCooldownSeconds === 'number' &&
        parsed.attendancePunchCooldownSeconds >= 5 &&
        parsed.attendancePunchCooldownSeconds <= 3600
          ? parsed.attendancePunchCooldownSeconds
          : DEFAULT_SETTINGS.attendancePunchCooldownSeconds,
      attendanceExitSeconds:
        typeof parsed.attendanceExitSeconds === 'number' &&
        parsed.attendanceExitSeconds >= 10 &&
        parsed.attendanceExitSeconds <= 3600
          ? parsed.attendanceExitSeconds
          : DEFAULT_SETTINGS.attendanceExitSeconds,
      livenessEnabled:
        typeof parsed.livenessEnabled === 'boolean'
          ? parsed.livenessEnabled
          : DEFAULT_SETTINGS.livenessEnabled,
      alertsEnabled:
        typeof parsed.alertsEnabled === 'boolean'
          ? parsed.alertsEnabled
          : DEFAULT_SETTINGS.alertsEnabled,
      alertUnknown:
        typeof parsed.alertUnknown === 'boolean'
          ? parsed.alertUnknown
          : DEFAULT_SETTINGS.alertUnknown,
      speakGreeting:
        typeof parsed.speakGreeting === 'boolean'
          ? parsed.speakGreeting
          : DEFAULT_SETTINGS.speakGreeting,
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
