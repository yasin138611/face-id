export type DetectorModel = 'tiny' | 'ssd';

export type AppView = 'live' | 'people' | 'history';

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
}

export interface DetectedFaceItem {
  id: string;
  box: FaceBox;
  landmarks: FacePoint[];
  descriptor: number[];
  thumbnail: string;
  detectionScore: number;
  match: FaceMatchResult;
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

export interface AppSettings {
  threshold: number; // 0.35..0.70, default 0.50
  detector: DetectorModel;
  showLandmarks: boolean;
  mirrorCamera: boolean;
  autoLog: boolean;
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
