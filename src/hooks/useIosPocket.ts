import BluetoothSdk from '@mentra/bluetooth-sdk';
import type {GlassesRuntimeState} from '@mentra/bluetooth-sdk/react';
import * as Location from 'expo-location';
import {useCallback, useEffect, useRef, useState, type RefObject} from 'react';
import {AppState, Vibration} from 'react-native';
import {CAPTURE_INTERVAL_MS, POCKET_RUN_LIMIT_MS} from '../core/captureConfig';
import {withDeadline} from '../core/deadline';
import {PocketPolicy, idleExpired, runLimitReached} from '../core/pocketPolicy';
import {runEndReason, runLogLine, runLogName} from '../core/pocketRunLog';
import {loadIosPocketPrefs, saveIosPocketPrefs} from '../services/iosPocketPrefs';
import {keepAlive} from '../services/pocketKeepAlive';
import type {PocketState} from '../services/pocketCapture';

export type PocketPhoto = {
  requestId: string; requestedAt: number; receivedAt: number; bytes?: number; method: string; kept: boolean; reason: string;
};
/** What iOS pocket mode needs from the capture loop in useAutoCapture. */
export type PocketCaptureControl = {
  /** Runs until stopped; resolves with the error that ended the run, or null. */
  start(options: {background: {onPhoto(photo: PocketPhoto): void; onError(message: string): void}}): Promise<string | null>;
  stop(): void;
};

type Run = {name: string; began: number; photos: number; limitReached: boolean; fault: string | null; done: Promise<void>};

const OFF: PocketState = {active: false, starting: false, importing: false, phase: 'off', message: 'Pocket mode is off', saved: 0, buttonId: ''};
const GALLERY_TIMEOUT_MS = 20_000;

/**
 * iOS pocket mode. Android runs pocket capture in a native foreground service; iOS has no equivalent, so here the
 * normal capture loop keeps running in the background while modules/pocket-keep-alive holds the app awake with
 * coarse location updates. Button handling, limits, end reasons and the run log follow PocketCaptureService.kt.
 */
export function useIosPocket(input: {
  capture: RefObject<PocketCaptureControl | null>;
  glasses: GlassesRuntimeState;
  galleryModeEnabled: boolean;
  setGalleryModeEnabled(enabled: boolean): Promise<unknown>;
  transfer: 'auto' | 'ble';
}) {
  const [state, setState] = useState<PocketState>(OFF);
  const current = useRef(input);
  current.current = input;
  const policy = useRef(new PocketPolicy());
  const run = useRef<Run | null>(null);
  const saved = useRef(0);
  const idleSince = useRef(0);
  const exiting = useRef<Promise<void> | null>(null);
  const galleryOriginal = useRef(true);
  const logChain = useRef(Promise.resolve());
  const mounted = useRef(false);

  const report = useCallback((message: string) => {
    if (!mounted.current) return;
    const phase = policy.current.phase;
    setState({active: phase !== 'off', starting: phase === 'preparing', importing: false, phase, message,
      saved: saved.current, buttonId: policy.current.button});
  }, []);

  /** Appends one run log line. Logging never interrupts capture, so failures are only reported to the console. */
  const log = useCallback((target: Run, event: string, fields: Record<string, unknown>) => {
    const glasses = current.current.glasses;
    const battery = glasses.connected ? glasses.battery : null;
    const t = Date.now();
    // Whether the app was on screen: photos logged as 'background' prove the keep-alive works while locked.
    const appState = AppState.currentState;
    logChain.current = logChain.current.then(async () => {
      const phone = await keepAlive!.phoneStatus().catch(() => null);
      await keepAlive!.appendRunLog(target.name, runLogLine(event, t, {...fields, appState}, phone, battery));
    }).catch((error: unknown) => console.warn('[Pocket] Run log write failed', error));
    return logChain.current;
  }, []);

  /** Gives the glasses button back to the gallery and releases the keep-alive. */
  const release = useCallback(async () => {
    try {
      if (current.current.glasses.connected) {
        await withDeadline(current.current.setGalleryModeEnabled(galleryOriginal.current), GALLERY_TIMEOUT_MS, 'Timed out restoring the glasses button');
        await saveIosPocketPrefs(policy.current.button ? {button: policy.current.button} : {});
      }
      // While disconnected the saved galleryOriginal stays, so the next enable restores it.
    } catch (error) { console.warn('[Pocket] Could not restore gallery mode', error); }
    await keepAlive?.stop().catch(() => undefined);
  }, []);

  const shutdown = useCallback((fault: string | null, finalMessage = 'Pocket mode is off') => {
    if (exiting.current) return exiting.current;
    const exit = (async () => {
      const active = run.current;
      if (active && fault !== null && active.fault === null) active.fault = fault;
      policy.current.phase = 'stopping';
      report(active ? 'Finishing the current photo' : 'Exiting pocket mode');
      if (active) { current.current.capture.current?.stop(); await active.done; }
      await release();
      policy.current.phase = 'off';
      report(fault !== null ? `Pocket capture stopped: ${fault}` : finalMessage);
    })();
    exiting.current = exit.finally(() => { exiting.current = null; });
    return exiting.current;
  }, [release, report]);

  const beginCapture = useCallback(async () => {
    const capture = current.current.capture.current;
    if (run.current) return;
    if (!capture) { void shutdown('Capture is not ready'); return; }
    const startedAt = Date.now();
    const session = `pocket-session-${startedAt.toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    let finish!: () => void;
    const active: Run = {name: runLogName(startedAt, session), began: startedAt, photos: 0, limitReached: false, fault: null,
      done: new Promise<void>((resolve) => { finish = resolve; })};
    run.current = active;
    saved.current = 0;
    feedback(true);
    report('Capturing. Short press to stop');
    // Diagnostics: whether the glasses camera was already busy (video, stream) when the run began.
    const camera = await withDeadline(BluetoothSdk.queryGalleryStatus(), 5_000, 'Gallery status timed out')
      .then((status) => ({cameraBusy: status.cameraBusy, cameraBusyReason: status.cameraBusyReason ?? null}), () => ({}));
    void log(active, 'start', {session, transfer: current.current.transfer, intervalMs: CAPTURE_INTERVAL_MS, runLimitMs: POCKET_RUN_LIMIT_MS,
      platform: 'ios', galleryMode: current.current.galleryModeEnabled, ...camera});
    let error: string | null;
    try {
      error = policy.current.phase !== 'capturing' ? null : await capture.start({background: {
        onPhoto: (photo) => {
          active.photos += 1;
          saved.current = active.photos;
          void log(active, 'photo', {...photo, saved: active.photos});
          report(policy.current.phase === 'stopping' ? 'Finishing the current photo' : 'Capturing. Short press to stop');
        },
        onError: (message) => { void log(active, 'error', {message}); },
      }});
    } catch (caught) { error = caught instanceof Error ? caught.message : String(caught); }
    if (error !== null && active.fault === null) active.fault = error;
    const exitingNow = exiting.current !== null;
    await log(active, 'end', {reason: runEndReason({limitReached: active.limitReached, fault: active.fault, exiting: exitingNow}),
      durationMs: Date.now() - active.began, photos: active.photos});
    run.current = null;
    finish();
    if (active.fault !== null) { void shutdown(active.fault); return; }
    if (exitingNow) return;
    policy.current.phase = 'armed';
    idleSince.current = Date.now();
    feedback(false);
    report(active.limitReached ? '12-hour limit reached. Capture stopped' : 'Stopped. Short press to start again');
  }, [log, report, shutdown]);

  const stopCapture = useCallback(() => {
    policy.current.phase = 'stopping';
    current.current.capture.current?.stop();
    report('Finishing the current photo');
  }, [report]);

  const enable = useCallback(async () => {
    if (!keepAlive) throw new Error('Install the updated iOS build to use pocket mode');
    if (policy.current.phase !== 'off' || exiting.current) return;
    const {glasses} = current.current;
    if (!glasses.connected || !glasses.ready) throw new Error('Connect your glasses and wait until they are ready.');
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) throw new Error('Allow location access (While Using the App) in Settings so pocket mode keeps running while the phone is locked.');
    policy.current.phase = 'preparing';
    saved.current = 0;
    report('Preparing pocket mode');
    try {
      const prefs = await loadIosPocketPrefs();
      // A value left by an app that closed mid-run wins: the glasses gallery is still disabled from that run.
      galleryOriginal.current = prefs.galleryOriginal ?? current.current.galleryModeEnabled;
      await saveIosPocketPrefs({...prefs, galleryOriginal: galleryOriginal.current});
      await keepAlive.start();
      await withDeadline(current.current.setGalleryModeEnabled(false), GALLERY_TIMEOUT_MS, 'Timed out preparing the glasses button');
      policy.current.button = prefs.button ?? '';
      policy.current.phase = policy.current.button ? 'armed' : 'binding';
      idleSince.current = Date.now();
      report(policy.current.button ? 'Ready. Short press to start' : 'Press the glasses action button once to bind (no capture)');
    } catch (error) {
      await release();
      policy.current.phase = 'off';
      report('Pocket mode is off');
      throw error;
    }
  }, [release, report]);

  const toggle = useCallback(() => {
    if (exiting.current) return;
    if (policy.current.phase === 'armed') { policy.current.phase = 'capturing'; void beginCapture(); }
    else if (policy.current.phase === 'capturing') stopCapture();
  }, [beginCapture, stopCapture]);

  const disable = useCallback(() => shutdown(null), [shutdown]);

  useEffect(() => {
    mounted.current = true;
    if (!keepAlive) return () => { mounted.current = false; };
    const button = BluetoothSdk.addListener('button_press', (event) => {
      if (exiting.current) return;
      const p = policy.current;
      const before = p.phase;
      const changed = p.press(event.buttonId, event.pressType, event.timestamp ?? 0, Date.now());
      if (before === 'binding' && p.phase === 'armed') {
        void saveIosPocketPrefs({button: p.button, galleryOriginal: galleryOriginal.current}).catch(() => undefined);
        feedback(false);
        report('Ready. Short press to start');
      } else if (changed && p.phase === 'capturing') void beginCapture();
      else if (changed && p.phase === 'stopping') stopCapture();
    });
    const appState = AppState.addEventListener('change', () => {
      if (run.current) void log(run.current, 'appState', {});
    });
    // Diagnostics: camera failures and photos the glasses took on their own (button) during a run.
    const photoStatus = BluetoothSdk.addListener('photo_status', (event) => {
      const source = event.resolvedConfig?.source;
      if (run.current && (event.status === 'failed' || event.errorCode || event.errorMessage || source === 'button')) {
        void log(run.current, 'glasses', {kind: 'photo_status', requestId: event.requestId, status: event.status, source,
          errorCode: event.errorCode, errorMessage: event.errorMessage});
      }
    });
    const cameraStatus = BluetoothSdk.addListener('camera_status', (event) => {
      if (run.current && (event.state === 'error' || event.errorCode)) {
        void log(run.current, 'glasses', {kind: 'camera_status', requestId: event.requestId, state: event.state,
          errorCode: event.errorCode, errorMessage: event.errorMessage});
      }
    });
    const lost = keepAlive.addListener('onKeepAliveLost', ({reason}) => {
      if (policy.current.phase !== 'off') void shutdown(reason);
    });
    const limits = setInterval(() => {
      const p = policy.current;
      const now = Date.now();
      if (run.current && p.phase === 'capturing' && runLimitReached(run.current.began, now)) {
        run.current.limitReached = true;
        stopCapture();
        report('12-hour limit reached. Capture stopped');
      } else if (!exiting.current && idleExpired(p.phase, idleSince.current, now)) {
        feedback(false);
        void shutdown(null, 'Pocket mode expired. Enable it again in the app');
      }
    }, 15_000);
    return () => {
      mounted.current = false;
      button.remove();
      appState.remove();
      photoStatus.remove();
      cameraStatus.remove();
      lost.remove();
      clearInterval(limits);
      void keepAlive?.stop().catch(() => undefined);
    };
  }, [beginCapture, log, report, shutdown, stopCapture]);

  const glassesConnected = input.glasses.connected;
  useEffect(() => {
    const phase = policy.current.phase;
    if (!glassesConnected && phase !== 'off' && phase !== 'preparing') void shutdown('Glasses disconnected');
  }, [glassesConnected, shutdown]);

  return {supported: !!keepAlive, state, busy: state.active, enable, toggle, disable};
}

/** Once to start, twice to stop, like Android. iOS may skip it while the phone is locked. */
function feedback(started: boolean) {
  Vibration.vibrate(started ? 400 : [0, 500]);
}
