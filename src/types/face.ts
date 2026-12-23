export type DetectorModel = 'tiny' | 'ssd';

export type AppView = 'live' | 'attendance' | 'people' | 'history';

export type LiveSourceMode = 'webcam' | 'image';

export type FacePoseAngle = 'front' | 'left' | 'right' | 'up' | 'down';

export interface FaceSample {
  id: string;
  descriptor: number[];
  thumbnail: string; // base64 JPEG crop of the face
  createdAt: string;
  detectionScore: number;
  angle?: FacePoseAngle;
}

export interface PersonRecord {
  id: string;
  name: string;
  role: string;
  notes: string;
  isVip?: boolean;
  samples: FaceSample[];
  createdAt: string;
  updatedAt: string;
}

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FacePoint {
  x: number;
  y: number;
}

export interface FaceMatchResult {
  matched: boolean;
  personId: string | null;
  personName: string;
  personRole: string;
  distance: number; // Euclidean distance (0 = identical, lower is better)
  confidence: number; // 0..100 human-readable similarity percentage
  threshold: number;
  runnerUpName?: string;
  margin?: number; // Gap between top-1 and top-2 distances
  isAmbiguous?: boolean;
}

export interface FaceQualityInfo {
  score: number; // 0..100
  ok: boolean;
  label: 'عالی' | 'خوب' | 'ضعیف';
  issues: string[];
  luminance: number;
  blurScore: number;
}

export type LivenessStatus = 'disabled' | 'checking' | 'verified';

export interface DetectedFaceItem {
  id: string;
  box: FaceBox;
  landmarks: FacePoint[];
  descriptor: number[];
  thumbnail: string;
  detectionScore: number;
  match: FaceMatchResult;
  quality?: FaceQualityInfo;
  lightingEnhanced?: boolean;
  trackPending?: boolean;
  livenessStatus?: LivenessStatus;
  livenessMethod?: 'blink' | 'head-turn' | null;
}

export interface RecognitionLogEntry {
  id: string;
  timestamp: string;
  source: LiveSourceMode;
  matched: boolean;
  personId: string | null;
  personName: string;
  personRole: string;
  confidence: number;
  distance: number;
  thumbnail: string;
}

export interface PresenceSession {
  id: string;
  checkIn: string; // ISO timestamp
  lastSeen: string; // ISO timestamp
  checkOut: string | null; // ISO timestamp when closed automatically after absence
  status: 'active' | 'closed';
}

export interface AttendanceRecord {
  id: string;
  dateKey: string; // Local YYYY-MM-DD
  personId: string;
  personName: string;
  personRole: string;
  firstCheckIn: string; // ISO timestamp
  lastCheckOut: string; // ISO timestamp
  sightings: number;
  isCurrentlyPresent?: boolean;
  sessions?: PresenceSession[];
}

export type AttendanceTriggerMode = 'punch' | 'presence';

export interface AppSettings {
  threshold: number; // 0.35..0.70, default 0.50
  detector: DetectorModel;
  enhancedAccuracy: boolean; // Multi-frame smoothing, TTA flip-averaging, & low-light boost
  showLandmarks: boolean;
  mirrorCamera: boolean;
  autoLog: boolean;
  attendanceMode: boolean;
  attendanceTriggerMode: AttendanceTriggerMode; // 'punch' = 1st scan IN, 2nd scan OUT
  attendancePunchCooldownSeconds: number; // Prevent accidental double-scan toggle
  attendanceExitSeconds: number; // Used only in continuous 'presence' mode
  livenessEnabled: boolean;
  alertsEnabled: boolean;
  alertUnknown: boolean;
  speakGreeting: boolean;
}

export interface SamplePortraitAsset {
  id: string;
  label: string;
  hint: string;
  src: string;
  suggestedName: string;
  suggestedRole: string;
}

export interface DatabaseExportPayload {
  schemaVersion: 1;
  exportedAt: string;
  people: PersonRecord[];
}
