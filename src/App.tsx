/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { LiveStage } from './components/LiveStage';
import { InspectionPanel } from './components/InspectionPanel';
import { EnrollModal } from './components/EnrollModal';
import { PeopleBank } from './components/PeopleBank';
import { HistoryView } from './components/HistoryView';
import { AttendanceView } from './components/AttendanceView';
import {
  detectAndRecognizeFaces,
  drawDetectionsOverlay,
  ensureFaceModels,
  loadImageElement,
} from './services/faceEngine';
import type {
  AppSettings,
  AppView,
  AttendanceRecord,
  DetectedFaceItem,
  FaceSample,
  LiveSourceMode,
  PersonRecord,
  RecognitionLogEntry,
  SamplePortraitAsset,
} from './types/face';
import {
  createDatabaseExport,
  cryptoId,
  logsToCsv,
  matchFaceDescriptor,
  parseImportedDatabase,
  shouldLogRecognition,
} from './utils/faceMath';
import { SAMPLE_PORTRAITS } from './utils/sampleAssets';
import {
  loadAttendance,
  loadLogs,
  loadPeople,
  loadSettings,
  MAX_STORED_LOGS,
  saveAttendance,
  saveLogs,
  savePeople,
  saveSettings,
} from './utils/storage';
import { requestCameraStream, type CameraErrorInfo } from './utils/camera';
import { estimateFacePoseFromLandmarks } from './utils/facePose';
import { downloadExcelReport, downloadPeopleExcel } from './utils/excelExport';
import {
  closeExpiredSessions,
  downloadMonthlyAttendanceExcel,
  formatDurationPersian,
  getLocalDateKey,
  recordPresenceSighting,
  recordPunchAttendance,
} from './utils/attendance';
import {
  createInitialLivenessState,
  updateLivenessState,
  type LivenessTrackerState,
} from './utils/liveness';
import { playAlertChime, speakPersianMessage } from './utils/alerts';
import { FaceTrackStabilizer } from './utils/faceTracker';

const WEBCAM_INTERVAL_TINY_MS = 200;
const WEBCAM_INTERVAL_SSD_MS = 300;
const ALERT_COOLDOWN_MS = 20_000;

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('live');
  const [sourceMode, setSourceMode] = useState<LiveSourceMode>('webcam');

  // Persistent state
  const [people, setPeople] = useState<PersonRecord[]>(() => loadPeople());
  const [logs, setLogs] = useState<RecognitionLogEntry[]>(() => loadLogs());
  const [attendance, setAttendance] = useState<AttendanceRecord[]>(() => loadAttendance());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  // Model loading state
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelProgressLabel, setModelProgressLabel] = useState('در حال راه‌اندازی...');
  const [modelProgressPercent, setModelProgressPercent] = useState(12);
  const [modelError, setModelError] = useState<string | null>(null);

  // Webcam state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [cameraError, setCameraError] = useState<CameraErrorInfo | null>(null);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  // Image test state
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageLabel, setImageLabel] = useState('');
  const [imageAnalyzing, setImageAnalyzing] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  // Detections state
  const [detections, setDetections] = useState<DetectedFaceItem[]>([]);

  // Modal & UI feedback
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<PersonRecord | null>(null);
  const [enrollInitialSamples, setEnrollInitialSamples] = useState<FaceSample[]>([]);
  const [highlightedPersonId, setHighlightedPersonId] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'default' | 'vip' | 'unknown' } | null>(
    null,
  );

  // Refs for loop stability
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const busyDetectRef = useRef(false);
  const lastDetectTsRef = useRef(0);
  const livenessMapRef = useRef<Map<string, LivenessTrackerState>>(new Map());
  const trackStabilizerRef = useRef(new FaceTrackStabilizer({ confirmFrames: 2, maxHistory: 4 }));
  const lastAlertTsRef = useRef<Map<string, number>>(new Map());

  const peopleRef = useRef(people);
  const logsRef = useRef(logs);
  const attendanceRef = useRef(attendance);
  const settingsRef = useRef(settings);
  const cameraPausedRef = useRef(cameraPaused);
  const activeViewRef = useRef(activeView);
  const sourceModeRef = useRef(sourceMode);

  useEffect(() => {
    peopleRef.current = people;
  }, [people]);

  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  useEffect(() => {
    attendanceRef.current = attendance;
  }, [attendance]);

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    cameraPausedRef.current = cameraPaused;
  }, [cameraPaused]);

  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);

  useEffect(() => {
    sourceModeRef.current = sourceMode;
  }, [sourceMode]);

  const showToast = useCallback(
    (text: string, kind: 'default' | 'vip' | 'unknown' = 'default') => {
      setToast({ text, kind });
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.kind === 'default' ? 3200 : 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Close expired sessions: in 'punch' mode only close stale previous-day shifts;
  // in 'presence' mode also auto-exit after absence timeout.
  useEffect(() => {
    const runSweep = () => {
      if (!settingsRef.current.attendanceMode) return;
      const isPresenceMode = settingsRef.current.attendanceTriggerMode === 'presence';
      const { records: swept, closedEvents } = closeExpiredSessions(
        attendanceRef.current,
        Date.now(),
        settingsRef.current.attendanceExitSeconds * 1000,
        { closeSameDayTimeout: isPresenceMode },
      );
      if (closedEvents.length === 0) return;

      attendanceRef.current = swept;
      setAttendance(swept);
      saveAttendance(swept);

      const latest = closedEvents[0];
      showToast(
        `خروج «${latest.personName}» ثبت شد · مدت حضور: ${formatDurationPersian(latest.durationMinutes)}`,
      );
      if (settingsRef.current.alertsEnabled) {
        playAlertChime('exit');
        if (settingsRef.current.speakGreeting) {
          speakPersianMessage(`خروج ${latest.personName} ثبت شد.`);
        }
      }
    };

    runSweep();
    const timer = window.setInterval(runSweep, 5_000);
    return () => window.clearInterval(timer);
  }, [showToast]);

  // Persist people & logs
  const commitPeople = useCallback((next: PersonRecord[]) => {
    const res = savePeople(next);
    if (!res.ok) {
      return res;
    }
    setPeople(next);
    return { ok: true as const };
  }, []);

  const recordLogEntries = useCallback(
    (items: DetectedFaceItem[], source: LiveSourceMode) => {
      if (items.length === 0) return;
      const currentSettings = settingsRef.current;
      const requireLiveness = source === 'webcam' && currentSettings.livenessEnabled;
      const eligible = items.filter((face) => {
        if (source === 'webcam' && face.trackPending) return false;
        if (requireLiveness && face.livenessStatus !== 'verified') return false;
        return true;
      });

      if (eligible.length === 0) return;

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // 1) Recognition history log
      if (currentSettings.autoLog) {
        const additions: RecognitionLogEntry[] = [];
        for (const face of eligible) {
          const { match } = face;
          if (
            shouldLogRecognition(
              [...additions, ...logsRef.current],
              match.personId,
              match.personName,
              nowMs,
              source === 'image' ? 1500 : 10_000,
            )
          ) {
            additions.push({
              id: cryptoId('log'),
              timestamp: nowIso,
              source,
              matched: match.matched,
              personId: match.personId,
              personName: match.personName,
              personRole: match.personRole,
              confidence: match.confidence,
              distance: match.distance,
              thumbnail: face.thumbnail,
            });
          }
        }

        if (additions.length > 0) {
          const updated = [...additions, ...logsRef.current].slice(0, MAX_STORED_LOGS);
          logsRef.current = updated;
          setLogs(updated);
          saveLogs(updated);
        }
      }

      // 2) Daily attendance auto-record (kiosk punch toggle OR continuous presence)
      if (currentSettings.attendanceMode) {
        let nextAttendance = attendanceRef.current;
        let attendanceChanged = false;
        const notifications: { text: string; kind: 'default' | 'vip' | 'exit' }[] = [];

        if (currentSettings.attendanceTriggerMode === 'punch') {
          const cooldownMs = currentSettings.attendancePunchCooldownSeconds * 1000;
          for (const face of eligible) {
            const { match } = face;
            if (match.matched && match.personId) {
              const res = recordPunchAttendance(nextAttendance, {
                personId: match.personId,
                personName: match.personName,
                personRole: match.personRole,
                timestampIso: nowIso,
                cooldownMs,
              });
              if (res.event === 'cooldown') continue;
              nextAttendance = res.records;
              attendanceChanged = true;

              if (res.event === 'check-in') {
                const matchedPerson = peopleRef.current.find((p) => p.id === match.personId);
                notifications.push({
                  text: `ورود «${match.personName}» ثبت شد`,
                  kind: matchedPerson?.isVip ? 'vip' : 'default',
                });
              } else if (res.event === 'check-out') {
                notifications.push({
                  text: `خروج «${match.personName}» ثبت شد · مدت حضور: ${formatDurationPersian(res.durationMinutes)}`,
                  kind: 'exit',
                });
              }
            }
          }
        } else {
          const exitTimeoutMs = currentSettings.attendanceExitSeconds * 1000;
          for (const face of eligible) {
            const { match } = face;
            if (match.matched && match.personId) {
              const res = recordPresenceSighting(nextAttendance, {
                personId: match.personId,
                personName: match.personName,
                personRole: match.personRole,
                timestampIso: nowIso,
                exitTimeoutMs,
              });
              nextAttendance = res.records;
              attendanceChanged = true;
              if (res.event === 'check-in') {
                notifications.push({ text: `ورود «${match.personName}» ثبت شد`, kind: 'default' });
              } else if (res.event === 're-entry') {
                notifications.push({ text: `بازگشت «${match.personName}» ثبت شد`, kind: 'default' });
              }
            }
          }
        }

        let handledExitAlert = false;
        if (attendanceChanged) {
          attendanceRef.current = nextAttendance;
          setAttendance(nextAttendance);
          saveAttendance(nextAttendance);
          if (notifications.length > 0 && !currentSettings.alertsEnabled) {
            const first = notifications[0];
            showToast(first.text, first.kind === 'vip' ? 'vip' : 'default');
          } else if (notifications.length > 0 && notifications[0].kind === 'exit') {
            handledExitAlert = true;
            playAlertChime('exit');
            showToast(notifications[0].text, 'default');
            if (currentSettings.speakGreeting) {
              speakPersianMessage(notifications[0].text.split('·')[0].trim());
            }
          }
        }

        if (handledExitAlert) return;
      }

      // 3) Audio chime, optional Persian speech, and visual banner alerts
      if (currentSettings.alertsEnabled) {
        for (const face of eligible) {
          const { match } = face;
          const alertKey = match.matched && match.personId ? match.personId : 'unknown';
          const lastTs = lastAlertTsRef.current.get(alertKey) ?? 0;
          if (nowMs - lastTs < ALERT_COOLDOWN_MS) continue;

          if (match.matched && match.personId) {
            const matchedPerson = peopleRef.current.find((p) => p.id === match.personId);
            const isVip = Boolean(matchedPerson?.isVip);
            lastAlertTsRef.current.set(alertKey, nowMs);
            playAlertChime(isVip ? 'vip' : 'welcome');
            showToast(
              isVip
                ? `خوش آمدید ${match.personName} (فرد ویژه)`
                : `خوش آمدید ${match.personName}`,
              isVip ? 'vip' : 'default',
            );
            if (currentSettings.speakGreeting) {
              speakPersianMessage(
                isVip ? `خوش آمدید ${match.personName}، فرد ویژه` : `خوش آمدید ${match.personName}`,
              );
            }
            break;
          }

          if (!match.matched && currentSettings.alertUnknown) {
            lastAlertTsRef.current.set(alertKey, nowMs);
            playAlertChime('unknown');
            showToast('هشدار: چهره ناشناس در کادر دیده شد', 'unknown');
            if (currentSettings.speakGreeting) {
              speakPersianMessage('هشدار. چهره ناشناس شناسایی شد.');
            }
            break;
          }
        }
      }
    },
    [showToast],
  );

  // Load face recognition models from local /models directory
  const initModels = useCallback(async (needSsd = false) => {
    setModelsLoading(true);
    setModelError(null);
    try {
      await ensureFaceModels(needSsd, (label, percent) => {
        setModelProgressLabel(label);
        setModelProgressPercent(percent);
      });
    } catch {
      setModelError(
        'امکان بارگذاری فایل‌های مدل تشخیص چهره وجود نداشت. صفحه را بازنشانی کنید و دوباره امتحان نمایید.',
      );
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void initModels(settingsRef.current.detector === 'ssd');
  }, [initModels]);

  // Clear canvas helper
  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  // Re-draw overlay whenever detections or visual toggles change
  const redrawCurrentOverlay = useCallback(
    (items: DetectedFaceItem[]) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (sourceModeRef.current === 'webcam') {
        const video = videoRef.current;
        if (!video || !video.videoWidth || !video.videoHeight) {
          clearCanvas();
          return;
        }
        drawDetectionsOverlay(canvas, items, video.videoWidth, video.videoHeight, {
          mirror: settingsRef.current.mirrorCamera,
          showLandmarks: settingsRef.current.showLandmarks,
        });
      } else {
        const img = imageRef.current;
        if (!img || !img.naturalWidth || !img.naturalHeight) {
          clearCanvas();
          return;
        }
        drawDetectionsOverlay(canvas, items, img.naturalWidth, img.naturalHeight, {
          mirror: false,
          showLandmarks: settingsRef.current.showLandmarks,
        });
      }
    },
    [clearCanvas],
  );

  // Re-match currently detected faces instantaneously whenever threshold or people database updates
  useEffect(() => {
    setDetections((prev) => {
      if (prev.length === 0) return prev;
      const mirrorX = sourceModeRef.current === 'webcam' && settingsRef.current.mirrorCamera;
      const updated = prev.map((face) => {
        const pose = estimateFacePoseFromLandmarks(face.landmarks, { mirrorX });
        return {
          ...face,
          match: matchFaceDescriptor(face.descriptor, people, settings.threshold, {
            queryAngle: pose.angle,
          }),
        };
      });
      redrawCurrentOverlay(updated);
      return updated;
    });
  }, [people, settings.threshold, redrawCurrentOverlay]);

  useEffect(() => {
    redrawCurrentOverlay(detections);
  }, [settings.showLandmarks, settings.mirrorCamera, detections, redrawCurrentOverlay]);

  // Handle window resize to keep overlay aligned
  useEffect(() => {
    const onResize = () => redrawCurrentOverlay(detections);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [detections, redrawCurrentOverlay]);

  // Stop webcam cleanly
  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraPaused(false);
    livenessMapRef.current.clear();
    trackStabilizerRef.current.clear();
    setDetections([]);
    clearCanvas();
  }, [clearCanvas]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  // List available camera devices
  const refreshCameraDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      setCameraDevices(cams);
      if (cams.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(cams[0].deviceId);
      }
    } catch {
      // Ignore enumeration errors
    }
  }, [selectedDeviceId]);

  // Real-time webcam detection loop
  const runDetectionLoop = useCallback(
    function tick(now: number) {
      if (!streamRef.current) return;
      const shouldProcess =
        activeViewRef.current === 'live' &&
        sourceModeRef.current === 'webcam' &&
        !cameraPausedRef.current;

      const detectInterval =
        settingsRef.current.detector === 'ssd' ? WEBCAM_INTERVAL_SSD_MS : WEBCAM_INTERVAL_TINY_MS;
      if (
        shouldProcess &&
        !busyDetectRef.current &&
        now - lastDetectTsRef.current >= detectInterval
      ) {
        const video = videoRef.current;
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          busyDetectRef.current = true;
          lastDetectTsRef.current = now;
          const useEnhanced = settingsRef.current.enhancedAccuracy;
          const mirrorX = settingsRef.current.mirrorCamera;
          void detectAndRecognizeFaces(video, peopleRef.current, {
            detector: settingsRef.current.detector,
            threshold: settingsRef.current.threshold,
            enhancedAccuracy: useEnhanced,
            useFlipTTA: false,
            mirrorX,
          })
            .then((found) => {
              if (!streamRef.current || sourceModeRef.current !== 'webcam') return;
              const nowMs = Date.now();
              const checkLiveness = settingsRef.current.livenessEnabled;

              const stabilized = useEnhanced
                ? (() => {
                    const tracks = trackStabilizerRef.current.update(
                      found.map((face) => ({
                        box: face.box,
                        descriptor: face.descriptor,
                        weight: Math.max(0.2, (face.quality?.score ?? 70) / 100) * face.detectionScore,
                      })),
                      nowMs,
                    );
                    return found.map((face, idx) => {
                      const tr = tracks[idx];
                      const pose = estimateFacePoseFromLandmarks(face.landmarks, { mirrorX });
                      const match = matchFaceDescriptor(
                        tr.smoothedDescriptor,
                        peopleRef.current,
                        settingsRef.current.threshold,
                        { queryAngle: pose.angle },
                      );
                      const vote = tr.updateMatch(match);
                      return {
                        ...face,
                        descriptor: tr.smoothedDescriptor,
                        match,
                        trackPending: !vote.confirmed && peopleRef.current.length > 0,
                      };
                    });
                  })()
                : found;

              const processed: DetectedFaceItem[] = checkLiveness
                ? stabilized.map((face) => {
                    const key = face.match.personId ?? 'unknown';
                    const prevState =
                      livenessMapRef.current.get(key) ?? createInitialLivenessState(nowMs);
                    const nextState = updateLivenessState(prevState, face.landmarks, nowMs, {
                      mirrorX,
                    });
                    livenessMapRef.current.set(key, nextState);
                    return {
                      ...face,
                      livenessStatus: nextState.verified ? 'verified' : 'checking',
                      livenessMethod: nextState.method,
                    };
                  })
                : stabilized.map((face) => ({
                    ...face,
                    livenessStatus: 'disabled',
                    livenessMethod: null,
                  }));

              if (checkLiveness) {
                for (const [key, st] of livenessMapRef.current.entries()) {
                  if (nowMs - st.lastSeenMs > 15_000) {
                    livenessMapRef.current.delete(key);
                  }
                }
              }

              setDetections(processed);
              redrawCurrentOverlay(processed);
              recordLogEntries(processed, 'webcam');
            })
            .catch(() => {
              // Skip transient frame errors silently
            })
            .finally(() => {
              busyDetectRef.current = false;
            });
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    },
    [redrawCurrentOverlay, recordLogEntries],
  );

  // Start webcam
  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      setCameraError(null);
      setSourceMode('webcam');

      try {
        await ensureFaceModels(settingsRef.current.detector === 'ssd');
      } catch {
        setCameraError({
          code: 'busy-or-error',
          message: 'مدل‌های تشخیص چهره هنوز آماده نیستند.',
          hint: 'چند لحظه صبر کنید یا صفحه را تازه‌سازی نمایید.',
        });
        return;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      const targetDeviceId = deviceIdOverride ?? selectedDeviceId;
      const result = await requestCameraStream({
        deviceId: targetDeviceId || undefined,
        idealWidth: 1280,
        idealHeight: 720,
      });

      if (!result.ok) {
        setCameraError(result.error);
        setCameraActive(false);
        return;
      }

      try {
        streamRef.current = result.stream;
        if (videoRef.current) {
          videoRef.current.srcObject = result.stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
        setCameraPaused(false);
        await refreshCameraDevices();

        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(runDetectionLoop);
      } catch {
        result.stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setCameraError({
          code: 'busy-or-error',
          message: 'پخش تصویر وبکم انجام نشد.',
          hint: 'دوباره روی «فعال‌سازی وبکم» بزنید یا برنامه را در تب جدید مرورگر باز کنید.',
        });
        setCameraActive(false);
      }
    },
    [selectedDeviceId, refreshCameraDevices, runDetectionLoop],
  );

  // Analyze static image
  const analyzeStaticImage = useCallback(
    async (src: string, label: string, detectorOverride?: AppSettings['detector']) => {
      setImageSrc(src);
      setImageLabel(label);
      setImageError(null);
      setImageAnalyzing(true);
      setDetections([]);
      clearCanvas();

      try {
        const activeDetector = detectorOverride ?? settingsRef.current.detector;
        await ensureFaceModels(activeDetector === 'ssd');
        const img = await loadImageElement(src);

        // Wait a frame so DOM <img> has updated natural dimensions & layout
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

        const found = await detectAndRecognizeFaces(img, peopleRef.current, {
          detector: activeDetector,
          threshold: settingsRef.current.threshold,
          enhancedAccuracy: settingsRef.current.enhancedAccuracy,
          useFlipTTA: settingsRef.current.enhancedAccuracy,
        });

        setDetections(found);
        // Ensure canvas dimensions match rendered <img>
        requestAnimationFrame(() => {
          const canvas = canvasRef.current;
          if (canvas && img.naturalWidth && img.naturalHeight) {
            drawDetectionsOverlay(canvas, found, img.naturalWidth, img.naturalHeight, {
              mirror: false,
              showLandmarks: settingsRef.current.showLandmarks,
            });
          }
        });
        recordLogEntries(found, 'image');
      } catch {
        setImageError('تحلیل تصویر با خطا مواجه شد. لطفاً تصویر واضح‌تری انتخاب کنید.');
      } finally {
        setImageAnalyzing(false);
      }
    },
    [clearCanvas, recordLogEntries],
  );

  const handleSelectImageFile = useCallback(
    (file: File) => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;
      setSourceMode('image');
      void analyzeStaticImage(url, file.name, 'ssd');
    },
    [analyzeStaticImage],
  );

  const handleSelectSamplePortrait = useCallback(
    (sample: SamplePortraitAsset) => {
      setSourceMode('image');
      void analyzeStaticImage(sample.src, sample.label, settingsRef.current.detector);
    },
    [analyzeStaticImage],
  );

  // Switch between webcam and image source modes
  const handleChangeSourceMode = useCallback(
    (mode: LiveSourceMode) => {
      setSourceMode(mode);
      if (mode === 'image') {
        if (cameraActive) {
          stopCamera();
        }
        // If we already have an image loaded, re-analyze it cleanly
        if (imageSrc) {
          void analyzeStaticImage(imageSrc, imageLabel);
        } else {
          setDetections([]);
          clearCanvas();
        }
      } else {
        setDetections([]);
        clearCanvas();
      }
    },
    [cameraActive, stopCamera, imageSrc, imageLabel, analyzeStaticImage, clearCanvas],
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (patch.detector === 'ssd') {
          void ensureFaceModels(true);
        }
        if (patch.livenessEnabled === false) {
          livenessMapRef.current.clear();
        }
        if (patch.enhancedAccuracy === false) {
          trackStabilizerRef.current.clear();
        }
        return next;
      });
      if (
        patch.detector &&
        sourceModeRef.current === 'image' &&
        imageSrc
      ) {
        void analyzeStaticImage(imageSrc, imageLabel, patch.detector);
      }
    },
    [imageSrc, imageLabel, analyzeStaticImage],
  );

  // Enroll / Edit flows
  const handleOpenNewEnroll = useCallback(() => {
    setEditingPerson(null);
    setEnrollInitialSamples([]);
    setEnrollOpen(true);
  }, []);

  const handleQuickEnroll = useCallback((face: DetectedFaceItem) => {
    setEditingPerson(null);
    const pose = estimateFacePoseFromLandmarks(face.landmarks, {
      mirrorX: sourceModeRef.current === 'webcam' && settingsRef.current.mirrorCamera,
    });
    setEnrollInitialSamples([
      {
        id: cryptoId('sample'),
        descriptor: face.descriptor,
        thumbnail: face.thumbnail,
        createdAt: new Date().toISOString(),
        detectionScore: face.detectionScore,
        angle: pose.angle,
      },
    ]);
    setEnrollOpen(true);
  }, []);

  const handleEditPerson = useCallback((person: PersonRecord) => {
    setEditingPerson(person);
    setEnrollInitialSamples([]);
    setEnrollOpen(true);
  }, []);

  const handleSavePerson = useCallback(
    (payload: {
      id?: string;
      name: string;
      role: string;
      notes: string;
      isVip: boolean;
      samples: FaceSample[];
    }) => {
      const now = new Date().toISOString();
      let nextPeople: PersonRecord[];

      if (payload.id) {
        nextPeople = people.map((p) =>
          p.id === payload.id
            ? {
                ...p,
                name: payload.name,
                role: payload.role,
                notes: payload.notes,
                isVip: payload.isVip,
                samples: payload.samples,
                updatedAt: now,
              }
            : p,
        );
      } else {
        const newPerson: PersonRecord = {
          id: cryptoId('person'),
          name: payload.name,
          role: payload.role,
          notes: payload.notes,
          isVip: payload.isVip,
          samples: payload.samples,
          createdAt: now,
          updatedAt: now,
        };
        nextPeople = [newPerson, ...people];
      }

      const res = commitPeople(nextPeople);
      if (res.ok) {
        showToast(
          payload.id
            ? `پروفایل «${payload.name}» به‌روزرسانی شد.`
            : `«${payload.name}» به بانک چهره‌ها اضافه شد.`,
        );
      }
      return res;
    },
    [people, commitPeople, showToast],
  );

  const handleDeletePerson = useCallback(
    (personId: string) => {
      const target = people.find((p) => p.id === personId);
      const next = people.filter((p) => p.id !== personId);
      const res = commitPeople(next);
      if (res.ok && target) {
        showToast(`پروفایل «${target.name}» حذف شد.`);
      }
    },
    [people, commitPeople, showToast],
  );

  const handleInspectPerson = useCallback((personId: string) => {
    setHighlightedPersonId(personId);
    setActiveView('people');
    window.setTimeout(() => setHighlightedPersonId(null), 3000);
  }, []);

  // Load 2 real demo profiles (Sara & Ali) extracted from local studio portraits
  const handleLoadDemoProfiles = useCallback(async () => {
    setDemoLoading(true);
    try {
      await ensureFaceModels(true);
      const saraAssets = SAMPLE_PORTRAITS.filter((s) => s.id === 'sara-1' || s.id === 'sara-2');
      const aliAsset = SAMPLE_PORTRAITS.find((s) => s.id === 'ali-1');
      const now = new Date().toISOString();
      const created: PersonRecord[] = [];

      const extractSamples = async (assets: SamplePortraitAsset[]): Promise<FaceSample[]> => {
        const out: FaceSample[] = [];
        for (const a of assets) {
          const img = await loadImageElement(a.src);
          const found = await detectAndRecognizeFaces(img, [], {
            detector: 'ssd',
            threshold: 0.5,
            enhancedAccuracy: true,
            useFlipTTA: true,
          });
          if (found.length > 0) {
            const pose = estimateFacePoseFromLandmarks(found[0].landmarks);
            out.push({
              id: cryptoId('sample'),
              descriptor: found[0].descriptor,
              thumbnail: found[0].thumbnail,
              createdAt: now,
              detectionScore: found[0].detectionScore,
              angle: pose.angle,
            });
          }
        }
        return out;
      };

      const saraSamples = await extractSamples(saraAssets);
      if (saraSamples.length > 0) {
        created.push({
          id: cryptoId('person'),
          name: 'سارا احمدی',
          role: 'طراح محصول',
          notes: 'پروفایل نمونه برای آزمایش تشخیص چهره',
          samples: saraSamples,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (aliAsset) {
        const aliSamples = await extractSamples([aliAsset]);
        if (aliSamples.length > 0) {
          created.push({
            id: cryptoId('person'),
            name: 'علی رضایی',
            role: 'مهندس نرم‌افزار',
            notes: 'پروفایل نمونه برای آزمایش تشخیص چهره',
            samples: aliSamples,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      if (created.length > 0) {
        const res = commitPeople([...created, ...peopleRef.current]);
        if (res.ok) {
          showToast('پروفایل‌های نمونه سارا و علی اضافه شدند. حالا «تصویر دونفره» را امتحان کنید!');
        }
      }
    } catch {
      showToast('خطا در بارگذاری پروفایل‌های نمونه.');
    } finally {
      setDemoLoading(false);
    }
  }, [commitPeople, showToast]);

  // Export & Import JSON database
  const handleExportJson = useCallback(() => {
    const payload = createDatabaseExport(people);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chehrehnegar-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('فایل پشتیبان بانک چهره‌ها دانلود شد.');
  }, [people, showToast]);

  const handleImportJson = useCallback(
    async (file: File) => {
      setImportFeedback(null);
      try {
        const text = await file.text();
        const parsed = parseImportedDatabase(text);
        if (!parsed.ok) {
          setImportFeedback({ kind: 'error', text: parsed.error || 'فایل پشتیبان نامعتبر است.' });
          return;
        }
        const existingIds = new Set(people.map((p) => p.id));
        const merged = [
          ...parsed.people.filter((p) => !existingIds.has(p.id)),
          ...people,
        ];
        const res = commitPeople(merged);
        if (res.ok) {
          setImportFeedback({
            kind: 'success',
            text: `${parsed.people.length} پروفایل با موفقیت بازیابی شد.`,
          });
        } else {
          setImportFeedback({ kind: 'error', text: res.error || 'خطا در ذخیره‌سازی.' });
        }
      } catch {
        setImportFeedback({ kind: 'error', text: 'خطا در خواندن فایل انتخاب‌شده.' });
      }
    },
    [people, commitPeople],
  );

  // History & People Excel exports
  const handleExportHistoryExcel = useCallback(() => {
    downloadExcelReport(logs, people);
    showToast('فایل اکسل ۳ شیته گزارش شناسایی ذخیره شد.');
  }, [logs, people, showToast]);

  const handleExportPeopleExcel = useCallback(() => {
    downloadPeopleExcel(people);
    showToast('فایل اکسل بانک افراد ذخیره شد.');
  }, [people, showToast]);

  const handleExportCsv = useCallback(() => {
    const csv = logsToCsv(logs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chehrehnegar-history-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('فایل CSV تاریخچه ذخیره شد.');
  }, [logs, showToast]);

  const handleClearLogs = useCallback(() => {
    setLogs([]);
    logsRef.current = [];
    saveLogs([]);
    showToast('تاریخچه شناسایی پاکسازی شد.');
  }, [showToast]);

  const handleExportMonthlyAttendance = useCallback(
    (monthKey: string) => {
      downloadMonthlyAttendanceExcel(attendance, monthKey);
      showToast('فایل اکسل ماهانه حضور و غیاب ذخیره شد.');
    },
    [attendance, showToast],
  );

  const handleClearAttendance = useCallback(() => {
    setAttendance([]);
    attendanceRef.current = [];
    saveAttendance([]);
    showToast('سوابق حضور و غیاب پاکسازی شد.');
  }, [showToast]);

  const todayKey = useMemo(() => getLocalDateKey(new Date()), []);
  const todayAttendance = useMemo(
    () => attendance.filter((r) => r.dateKey === todayKey),
    [attendance, todayKey],
  );
  const attendanceTodayCount = todayAttendance.length;

  const handleManualPunch = useCallback(
    (person: { id: string; name: string; role: string }) => {
      const nowIso = new Date().toISOString();
      const res = recordPunchAttendance(attendanceRef.current, {
        personId: person.id,
        personName: person.name,
        personRole: person.role,
        timestampIso: nowIso,
        bypassCooldown: true,
      });
      attendanceRef.current = res.records;
      setAttendance(res.records);
      saveAttendance(res.records);

      if (res.event === 'check-in') {
        showToast(`ورود «${person.name}» ثبت شد.`);
        if (settingsRef.current.alertsEnabled) {
          const matchedPerson = peopleRef.current.find((p) => p.id === person.id);
          playAlertChime(matchedPerson?.isVip ? 'vip' : 'welcome');
          if (settingsRef.current.speakGreeting) {
            speakPersianMessage(`ورود ${person.name} ثبت شد.`);
          }
        }
      } else if (res.event === 'check-out') {
        showToast(
          `خروج «${person.name}» ثبت شد · مدت حضور: ${formatDurationPersian(res.durationMinutes)}`,
        );
        if (settingsRef.current.alertsEnabled) {
          playAlertChime('exit');
          if (settingsRef.current.speakGreeting) {
            speakPersianMessage(`خروج ${person.name} ثبت شد.`);
          }
        }
      }
    },
    [showToast],
  );

  const matchedCount = useMemo(
    () => detections.filter((d) => d.match.matched).length,
    [detections],
  );

  const hasActiveSource =
    (sourceMode === 'webcam' && cameraActive) || (sourceMode === 'image' && Boolean(imageSrc));

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F6F8] text-[#111827]">
      <TopBar
        activeView={activeView}
        onChangeView={setActiveView}
        onOpenEnroll={handleOpenNewEnroll}
        peopleCount={people.length}
        logsCount={logs.length}
        attendanceTodayCount={attendanceTodayCount}
      />

      <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 py-6">
        {/* Contextual Page Heading */}
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h1 className="text-[22px] font-bold tracking-tight text-[#111827]">
              {activeView === 'live'
                ? 'پایش و شناسایی چهره'
                : activeView === 'attendance'
                  ? 'حضور و غیاب روزانه و ماهانه'
                  : activeView === 'people'
                    ? 'بانک افراد ثبت‌شده'
                    : 'تاریخچه شناسایی'}
            </h1>
            <p className="text-[13px] text-[#6B7280] mt-0.5">
              {activeView === 'live'
                ? 'چهره افراد را از طریق وبکم زنده یا تصویر با افراد ثبت‌شده مقایسه و شناسایی کنید.'
                : activeView === 'attendance'
                  ? 'اولین ورود، آخرین خروج و مجموع مدت حضور هر فرد به‌صورت خودکار محاسبه و برای اکسل ماهانه آماده می‌شود.'
                  : activeView === 'people'
                    ? 'پروفایل افراد و نمونه‌های چهره ذخیره‌شده در مرورگر را مدیریت یا پشتیبان‌گیری کنید.'
                    : 'سوابق زمان‌بندی‌شده چهره‌های شناسایی‌شده و ناشناس را مرور و خروجی بگیرید.'}
            </p>
          </div>
          {activeView === 'live' && people.length > 0 && (
            <span className="text-[12px] text-[#4B5563] tabular-nums">
              مقایسه با {people.length} فرد ثبت‌شده
            </span>
          )}
        </div>

        {/* Views */}
        <div className={activeView === 'live' ? 'block' : 'hidden'}>
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
            <LiveStage
              sourceMode={sourceMode}
              onChangeSourceMode={handleChangeSourceMode}
              modelsLoading={modelsLoading}
              modelProgressLabel={modelProgressLabel}
              modelProgressPercent={modelProgressPercent}
              modelError={modelError}
              onRetryModels={() => void initModels(settings.detector === 'ssd')}
              cameraActive={cameraActive}
              cameraPaused={cameraPaused}
              cameraError={cameraError}
              cameraDevices={cameraDevices}
              selectedDeviceId={selectedDeviceId}
              mirrorCamera={settings.mirrorCamera}
              onStartCamera={() => void startCamera()}
              onStopCamera={stopCamera}
              onTogglePause={() => setCameraPaused((p) => !p)}
              onToggleMirror={() =>
                handleUpdateSettings({ mirrorCamera: !settings.mirrorCamera })
              }
              onSelectCamera={(devId) => {
                setSelectedDeviceId(devId);
                if (cameraActive) void startCamera(devId);
              }}
              imageSrc={imageSrc}
              imageLabel={imageLabel}
              imageAnalyzing={imageAnalyzing}
              imageError={imageError}
              onSelectImageFile={handleSelectImageFile}
              onSelectSamplePortrait={handleSelectSamplePortrait}
              videoRef={videoRef}
              imageRef={imageRef}
              canvasRef={canvasRef}
              detectedCount={detections.length}
              matchedCount={matchedCount}
            />

            <InspectionPanel
              detections={detections}
              settings={settings}
              peopleCount={people.length}
              hasActiveSource={hasActiveSource}
              todayAttendance={todayAttendance}
              onUpdateSettings={handleUpdateSettings}
              onQuickEnroll={handleQuickEnroll}
              onInspectPerson={handleInspectPerson}
              onManualPunch={handleManualPunch}
              onLoadDemoProfiles={() => void handleLoadDemoProfiles()}
              demoLoading={demoLoading}
            />
          </div>
        </div>

        {activeView === 'attendance' && (
          <AttendanceView
            records={attendance}
            attendanceEnabled={settings.attendanceMode}
            triggerMode={settings.attendanceTriggerMode}
            punchCooldownSeconds={settings.attendancePunchCooldownSeconds}
            exitTimeoutSeconds={settings.attendanceExitSeconds}
            onToggleAttendance={(enabled) => handleUpdateSettings({ attendanceMode: enabled })}
            onChangeTriggerMode={(mode) => handleUpdateSettings({ attendanceTriggerMode: mode })}
            onChangePunchCooldown={(seconds) =>
              handleUpdateSettings({ attendancePunchCooldownSeconds: seconds })
            }
            onChangeExitTimeout={(seconds) =>
              handleUpdateSettings({ attendanceExitSeconds: seconds })
            }
            onExportMonthlyExcel={handleExportMonthlyAttendance}
            onClearAttendance={handleClearAttendance}
          />
        )}

        {activeView === 'people' && (
          <PeopleBank
            people={people}
            highlightedPersonId={highlightedPersonId}
            onAddNew={handleOpenNewEnroll}
            onEdit={handleEditPerson}
            onDelete={handleDeletePerson}
            onExportExcel={handleExportPeopleExcel}
            onExportJson={handleExportJson}
            onImportJson={(file) => void handleImportJson(file)}
            onLoadDemoProfiles={() => void handleLoadDemoProfiles()}
            demoLoading={demoLoading}
            importFeedback={importFeedback}
          />
        )}

        {activeView === 'history' && (
          <HistoryView
            logs={logs}
            onExportExcel={handleExportHistoryExcel}
            onExportCsv={handleExportCsv}
            onClearLogs={handleClearLogs}
          />
        )}
      </main>

      <footer className="border-t border-[#E2E5EB] bg-white py-3.5 px-4 sm:px-6 mt-auto">
        <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#6B7280]">
          <span>چهره‌نگار · پردازش تصویر و شناسایی چهره به‌صورت کاملاً محلی در مرورگر</span>
          <span>اطلاعات چهره‌ها تنها روی دستگاه شما ذخیره می‌شوند</span>
        </div>
      </footer>

      <EnrollModal
        open={enrollOpen}
        editingPerson={editingPerson}
        initialSamples={enrollInitialSamples}
        onClose={() => setEnrollOpen(false)}
        onSave={handleSavePerson}
      />

      {toast && (
        <div
          role={toast.kind === 'unknown' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg text-white text-[13px] font-medium shadow-lg whitespace-nowrap max-w-[92vw] truncate ${
            toast.kind === 'vip'
              ? 'bg-[#0F766E]'
              : toast.kind === 'unknown'
                ? 'bg-[#991B1B]'
                : 'bg-[#111827]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
