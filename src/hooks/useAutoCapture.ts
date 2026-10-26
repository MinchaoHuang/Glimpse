import BluetoothSdk from '@mentra/bluetooth-sdk';
import MentraPhotoReceiver from '@mentra/bluetooth-sdk/photo-receiver';
import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {CaptureSession, type CapturePhase} from '../core/captureSession';
import {DescriptionWorker} from '../core/descriptionWorker';
import {KeyframePipeline, type PipelineOptions} from '../services/keyframePipeline';
import {analyzeFrame} from '../services/frameAnalyzer';
import {describeKeyframe} from '../services/describeKeyframe';
import {PhoneLocation} from '../services/phoneLocation';
import {discardReceivedPhoto, loadKeyframes, saveKeyframe, updateDescription, type KeyframeRecord} from '../services/keyframeStore';
import type {LocalVlm} from '../services/localVlm';
import {englishError} from '../core/englishPresentation';
import {pocketNative} from '../services/pocketCapture';

export type CaptureStats = {captured: number; discarded: number; errors: number; kept: number; lastCycleMs: number};
const INITIAL_STATS: CaptureStats = {captured: 0, discarded: 0, errors: 0, kept: 0, lastCycleMs: 0};

export function useAutoCapture(input: {
  connected: boolean; intervalMs: number; pipelineOptions: PipelineOptions; vlm: LocalVlm;
  modelBusy: boolean; externallyBusy: () => boolean; transferMethod: 'auto' | 'ble'; gpsEnabled: boolean; autoDescribe: boolean;
}) {
  const [phase, setPhase] = useState<CapturePhase>('idle');
  const [status, setStatus] = useState('Waiting for glasses');
  const [descriptionStatus, setDescriptionStatus] = useState('Descriptions are idle');
  const [stats, setStats] = useState<CaptureStats>(INITIAL_STATS);
  const [keyframes, setKeyframes] = useState<KeyframeRecord[]>([]);
  const [describing, setDescribing] = useState(false);
  const mounted = useRef(false);
  const currentInput = useRef(input);
  currentInput.current = input;
  const sessionRef = useRef<CaptureSession | null>(null);
  const activeRun = useRef<Promise<void> | null>(null);
  const startPending = useRef(false);
  const pipelineRef = useRef<KeyframePipeline | null>(null);
  const location = useRef(new PhoneLocation());
  const sessionId = useRef('');
  const workerRef = useRef<DescriptionWorker | null>(null);

  const upsert = (record: KeyframeRecord) => {
    if (!mounted.current) return;
    setKeyframes((rows) => {
      const existing = rows.find((row) => row.uri === record.uri);
      if (existing) return rows.map((row) => row.uri === record.uri ? record : row);
      return [record, ...rows];
    });
  };

  if (!workerRef.current) workerRef.current = new DescriptionWorker({
    list: loadKeyframes,
    available: () => mounted.current && AppState.currentState === 'active' &&
      currentInput.current.vlm.loaded && !currentInput.current.modelBusy && !currentInput.current.externallyBusy(),
    describe: (record, active) => describeKeyframe(record, currentInput.current.vlm, updateDescription, active),
    onResult: (record) => {
      upsert(record);
      if (mounted.current) setDescriptionStatus(record.description?.status === 'failed'
        ? `Description failed: ${englishError(record.description.error)}` : record.description?.status === 'complete' ? 'Scene description saved' : 'Descriptions paused');
    },
    onBusy: (busy) => { if (mounted.current) setDescribing(busy); },
    onError: (error) => { if (mounted.current) setDescriptionStatus(`Descriptions stopped: ${String(error)}`); },
  });

  if (!sessionRef.current) sessionRef.current = new CaptureSession({
    intervalMs: input.intervalMs,
    startReceiver: async () => {
      sessionId.current = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      pipelineRef.current = new KeyframePipeline({
        analyze: analyzeFrame,
        // CaptureSession owns the received file and deletes it after processing.
        discard: async () => {}, save: saveKeyframe,
        vlm: currentInput.current.vlm,
        describe: async (record) => record,
      }, currentInput.current.pipelineOptions);
      await location.current.start(currentInput.current.gpsEnabled);
      // A background transition may have cancelled startup while location was initializing.
      if (sessionRef.current!.phase !== 'starting') throw new Error('Startup cancelled');
      return (await MentraPhotoReceiver.startPhotoReceiver()).uploadUrl;
    },
    metadata: (requestedAt) => ({location: location.current.snapshot(requestedAt), sessionId: sessionId.current}),
    stopReceiver: async () => { location.current.stop(); await MentraPhotoReceiver.stopPhotoReceiver(); },
    requestPhoto: (requestId, webhookUrl) => BluetoothSdk.requestPhoto({
      requestId, webhookUrl, size: 'medium', compress: 'medium', authToken: null,
      save: false, sound: false, transferMethod: currentInput.current.transferMethod,
    }),
    discard: discardReceivedPhoto,
    process: async (uri, metadata, active) => {
      if (mounted.current) setStats((value) => ({...value, captured: value.captured + 1}));
      const result = await pipelineRef.current!.process(uri, metadata, active);
      if (!mounted.current) return;
      if (result.record) upsert(result.record);
      setStats((value) => ({...value, kept: value.kept + Number(result.kept),
        discarded: value.discarded + Number(!result.kept), lastCycleMs: Date.now() - metadata.requestedAt}));
      if (active()) {
        setStatus(`${result.kept ? 'Kept' : 'Discarded'}: ${result.reason}`);
        // VLM gate is deliberately serial. Do not compete for its context with the description worker.
        if (result.kept && currentInput.current.autoDescribe && !currentInput.current.pipelineOptions.useVlmGate) {
          void workerRef.current!.start();
        }
      }
    },
    onPhase: (value) => { if (mounted.current) setPhase(value); },
    onStatus: (value) => { if (mounted.current) setStatus(value); },
    onError: () => { if (mounted.current) setStats((value) => ({...value, errors: value.errors + 1})); },
  });

  const refresh = useCallback(async () => {
    const records = await loadKeyframes();
    if (mounted.current) setKeyframes(records);
  }, []);

  const stopDescribing = useCallback(() => {
    workerRef.current!.stop();
    currentInput.current.vlm.cancelCurrent();
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh().catch((error) => { if (mounted.current) setStatus(String(error)); });
    const subscription = MentraPhotoReceiver.addListener('photoUpload', (event) => sessionRef.current!.receive(event));
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        sessionRef.current!.stop('App moved to background');
        location.current.stop();
        stopDescribing();
      }
    });
    return () => {
      mounted.current = false;
      sessionRef.current!.stop('Screen closed');
      location.current.stop();
      stopDescribing();
      void (activeRun.current ?? Promise.resolve()).finally(() => subscription.remove()).catch(() => undefined);
      appState.remove();
    };
  }, [refresh, stopDescribing]);

  useEffect(() => { if (!input.connected) sessionRef.current!.stop('Glasses disconnected'); }, [input.connected]);
  useEffect(() => {
    if (input.autoDescribe && input.vlm.loaded && !input.modelBusy && !input.pipelineOptions.useVlmGate) {
      void workerRef.current!.start();
    } else if (!input.autoDescribe) stopDescribing();
  }, [input.autoDescribe, input.vlm.loaded, input.modelBusy, input.pipelineOptions.useVlmGate, stopDescribing]);

  const start = useCallback(async () => {
    const nativeReleaseIsSafe = () => sessionRef.current!.phase !== 'faulted';
    const current = currentInput.current;
    if (!current.connected) throw new Error('Connect your glasses and wait until they are ready.');
    if (AppState.currentState !== 'active') throw new Error('Keep the app in the foreground to start capture.');
    if (current.modelBusy || current.externallyBusy() || (current.pipelineOptions.useVlmGate && workerRef.current!.busy)) throw new Error('Wait for the current model operation to finish.');
    if (sessionRef.current!.phase === 'faulted') throw new Error('Capture is locked. Restart the app.');
    if (sessionRef.current!.phase !== 'idle' || startPending.current) return;
    startPending.current = true;
    let lease: string | undefined;
    try {
      if (pocketNative) lease = await pocketNative.acquireForeground();
      if (!mounted.current || AppState.currentState !== 'active') return;
      setStats(INITIAL_STATS);
      const run = sessionRef.current!.start();
      activeRun.current = run;
      try { await run; await refresh(); }
      finally { if (activeRun.current === run) activeRun.current = null; }
    } finally {
      try { if (lease) await pocketNative!.releaseForeground(lease, nativeReleaseIsSafe()); }
      finally { startPending.current = false; }
    }
  }, [refresh]);

  const describePending = useCallback(async () => {
    if (sessionRef.current!.phase !== 'idle' || currentInput.current.modelBusy || currentInput.current.externallyBusy()) return;
    if (!currentInput.current.vlm.loaded) throw new Error('Load a local VLM first.');
    await workerRef.current!.start(true);
  }, []);

  return {keyframes, refresh, canMutate: () => sessionRef.current!.phase === 'idle' && !workerRef.current!.busy, phase, running: phase === 'running' || phase === 'starting', busy: phase !== 'idle',
    start, stats, status, descriptionStatus, stop: () => { sessionRef.current!.stop(); stopDescribing(); },
    describing, describePending, stopDescribing};
}
