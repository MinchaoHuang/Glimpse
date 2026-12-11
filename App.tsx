import BluetoothSdk, {DeviceModels, type Device} from '@mentra/bluetooth-sdk';
import {useMentraBluetooth} from '@mentra/bluetooth-sdk/react';
import * as DocumentPicker from 'expo-document-picker';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  Modal,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {useAutoCapture} from './src/hooks/useAutoCapture';
import {LocalVlm} from './src/services/localVlm';
import * as Location from 'expo-location';
import {generateJournal, localDay, type Journal, type JournalEntry, type JournalSource} from './src/core/journal';
import {loadLatestJournal, saveJournal, deleteJournalsForFrame} from './src/services/journalStore';
import {loadKeyframes, saveKeyframe, deleteKeyframe} from './src/services/keyframeStore';
import {exportData} from './src/services/exportData';
import {modelSelectionStore} from './src/services/modelSelection';
import {englishCaptureReason, englishError, presentJournalInLanguage} from './src/core/englishPresentation';
import {LanguageProvider, Pressable, Text, TextInput, useLanguage} from './src/i18n/LanguageProvider';
import {usePocketCapture} from './src/hooks/usePocketCapture';
import {useIosPocket, type PocketCaptureControl} from './src/hooks/useIosPocket';
import {beginPocketImport, pocketNative, pocketSupported} from './src/services/pocketCapture';
import {importPocketPhotos} from './src/core/pocketImport';
import {KeyframePipeline} from './src/services/keyframePipeline';
import {analyzeFrame} from './src/services/frameAnalyzer';
import {deleteSelectedFrames} from './src/core/deleteSelectedFrames';
import {CAPTURE_INTERVAL_MS, PIPELINE_OPTIONS} from './src/core/captureConfig';

export default function AppRoot() {
  return <LanguageProvider><App /></LanguageProvider>;
}

function App() {
  const {language, locale, ready: languageReady, saving: languageSaving, changeLanguage, alert, t} = useLanguage();
  const pocket = usePocketCapture();
  const [pocketOperation, setPocketOperation] = useState(false);
  const [pocketMessage, setPocketMessage] = useState('');
  const mentra = useMentraBluetooth({
    defaultModel: DeviceModels.MentraLive,
    scanTimeoutMs: 10_000,
  });
  const connected = mentra.glasses.connected && mentra.glasses.ready;
  const scanInFlight = useRef(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanFeedback, setScanFeedback] = useState('Turn on your glasses, keep them nearby, and scan.');
  /** The scanned device being connected, so its row can show progress until the connection settles. */
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const vlmRef = useRef(new LocalVlm());
  const [modelUri, setModelUri] = useState(process.env.EXPO_PUBLIC_VLM_MODEL_URI ?? '');
  const [projectorUri, setProjectorUri] = useState(
    process.env.EXPO_PUBLIC_VLM_MMPROJ_URI ?? '',
  );
  const [modelName, setModelName] = useState('');
  const [projectorName, setProjectorName] = useState('');
  const [modelSelectionReady, setModelSelectionReady] = useState(false);
  const [vlmStatus, setVlmStatus] = useState('No model loaded. Visual filtering is active.');
  const [vlmBusy, setVlmBusy] = useState(false);
  const [useGpu, setUseGpu] = useState(Platform.OS === 'ios');
  const [useVlmGate, setUseVlmGate] = useState(false);
  const [forceBle, setForceBle] = useState(false);
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiBusy, setWifiBusy] = useState(false);
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [autoDescribe, setAutoDescribe] = useState(true);
  const [journal, setJournal] = useState<Journal | null>(null);
  const journalView = useMemo(() => journal ? presentJournalInLanguage(journal, language) : null, [journal, language]);
  const [journalDay, setJournalDay] = useState(localDay(Date.now()));
  const [journalStatus, setJournalStatus] = useState('No journal generated yet.');
  const [journalEntriesShown, setJournalEntriesShown] = useState(20);
  const captureRef = useRef<PocketCaptureControl | null>(null);
  const iosPocket = useIosPocket({
    capture: captureRef, glasses: mentra.glasses, galleryModeEnabled: mentra.sdk.galleryMode.enabled,
    setGalleryModeEnabled: mentra.setGalleryModeEnabled, transfer: forceBle ? 'ble' : 'auto',
  });
  const pocketBusy = !pocket.ready || pocket.state.active || pocket.state.starting || pocket.state.importing || iosPocket.busy;
  const [dataOperationBusy, setDataBusy] = useState(false);
  const dataBusy = dataOperationBusy || pocketBusy || pocketOperation;
  const [journalBusy, setJournalBusy] = useState(false);
  const [previewFrame, setPreviewFrame] = useState<{uri: string; createdAt: number} | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [selectingPhotos, setSelectingPhotos] = useState(false);
  const [selectedPhotoUris, setSelectedPhotoUris] = useState<Set<string>>(new Set());
  const [visiblePhotos, setVisiblePhotos] = useState(12);
  const operationRef = useRef(false);
  const journalCancelled = useRef(false);
  const capture = useAutoCapture({
    connected,
    intervalMs: CAPTURE_INTERVAL_MS,
    pipelineOptions: {...PIPELINE_OPTIONS, useVlmGate},
    modelBusy: !modelSelectionReady || vlmBusy || wifiBusy || dataBusy,
    gpsEnabled, autoDescribe,
    externallyBusy: () => operationRef.current || pocket.blocked.current,
    transferMethod: forceBle ? 'ble' : 'auto',
    vlm: vlmRef.current,
  });
  captureRef.current = capture;
  const photoActionsBusy = capture.busy || capture.describing || dataBusy || vlmBusy || wifiBusy;
  const selectedPhotos = capture.keyframes.filter((frame) => selectedPhotoUris.has(frame.uri));
  function togglePhotoSelection(uri: string) {
    if (photoActionsBusy) return;
    setSelectedPhotoUris((previous) => {
      const next = new Set(previous);
      if (next.has(uri)) next.delete(uri); else next.add(uri);
      return next;
    });
  }
  function confirmPhotoDeletion(uris: string[]) {
    if (photoActionsBusy || uris.length === 0) return;
    const confirmedUris = [...uris];
    alert(`Delete ${confirmedUris.length} photo(s)?`,
      'This permanently deletes the selected photos, their descriptions, and saved journals that reference them. This cannot be undone.', [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Delete', style: 'destructive', onPress: () => void runDataOperation(async () => {
          try {
            await deleteSelectedFrames({uris: confirmedUris, existingUris: (await loadKeyframes()).map((frame) => frame.uri),
              deleteJournals: deleteJournalsForFrame, deletePhoto: deleteKeyframe});
          } finally {
            // Some files may have been deleted before an I/O error. Reload actual
            // state rather than retaining stale selection, thumbnails or journals.
            setSelectedPhotoUris(new Set());
            setSelectingPhotos(false);
            setPreviewFrame(null);
            setJournal(null);
            await capture.refresh();
            setJournal(await loadLatestJournal());
          }
        })},
      ]);
  }
  const connectionLabel = useMemo(() => {
    const state = mentra.glasses.connection.state;
    if (state === 'connected') return mentra.glasses.ready ? 'Ready' : 'Starting up';
    if (state === 'scanning') return 'Scanning';
    if (state === 'connecting' || state === 'bonding') return 'Connecting';
    return 'Not connected';
  }, [mentra.glasses.connection.state, mentra.glasses.ready]);

  useEffect(() => {
    let active = true;
    void modelSelectionStore.load().then((saved) => {
      if (!active) return;
      if (saved.model) { setModelUri(saved.model.uri); setModelName(saved.model.name); }
      if (saved.projector) { setProjectorUri(saved.projector.uri); setProjectorName(saved.projector.name); }
    }).catch((error) => { if (active) setVlmStatus(`Could not restore saved models: ${formatError(error)}`); })
      .finally(() => { if (active) setModelSelectionReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void loadLatestJournal().then((value) => { if (active) setJournal(value); })
      .catch((error) => { if (active) setJournalStatus(formatError(error)); });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') { journalCancelled.current = true; vlmRef.current.cancelCurrent(); }
    });
    return () => { active = false; journalCancelled.current = true; subscription.remove(); };
  }, []);

  async function scan() {
    if (scanInFlight.current || (pocket.blocked.current && pocket.state.phase !== 'faulted') || pocketOperation) return;
    scanInFlight.current = true;
    setScanBusy(true);
    setScanFeedback('Checking Bluetooth and location permissions…');
    try {
      if (!(await ensureBluetoothPermissions())) {
        setScanFeedback('Allow Nearby devices and Precise location in Settings.');
        alert('Permissions required', 'Allow Nearby devices and Precise location in Settings, then scan again.');
        return;
      }
      setScanFeedback('Searching for Mentra Live. Keep this app open for about 10 seconds.');
      console.info('[Mentra scan] Starting');
      const devices = await mentra.scan.start();
      console.info(`[Mentra scan] Finished: ${devices.length} device(s)`);
      setScanFeedback(devices.length
        ? `Found ${devices.length} device(s). Tap a name below to connect.`
        : 'No Mentra Live found. Keep your glasses on and nearby, disconnect other phones or apps, and try again.');
    } catch (error) {
      const message = formatError(error);
      setScanFeedback(`Scan failed: ${message}`);
      console.warn('[Mentra scan] Failed:', message);
      alert('Scan failed', message);
    } finally {
      scanInFlight.current = false;
      setScanBusy(false);
    }
  }

  function connectTo(device: Device) {
    if (connectingId) return;
    const name = device.name || 'Mentra Live';
    setConnectingId(device.id);
    setScanFeedback(`Connecting to ${name}…`);
    void mentra.connect(device)
      .catch((error) => {
        setScanFeedback(`Could not connect to ${name}. Tap it to try again.`);
        alert('Connection failed', formatError(error));
      })
      .finally(() => setConnectingId(null));
  }

  async function chooseModel(kind: 'model' | 'projector') {
    if (!modelSelectionReady || !capture.canMutate() || operationRef.current || pocket.blocked.current) return;
    operationRef.current = true;
    setVlmBusy(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      if (!result.assets[0]?.name.toLowerCase().endsWith('.gguf')) {
        alert('Unsupported file', 'Select a .gguf file.');
        return;
      }
      const asset = result.assets[0]!;
      const saved = await modelSelectionStore.save(kind, {uri: asset.uri, name: asset.name});
      if (kind === 'model') { setModelUri(saved.uri); setModelName(saved.name); }
      else { setProjectorUri(saved.uri); setProjectorName(saved.name); }
    } finally {
      operationRef.current = false;
      setVlmBusy(false);
    }
  }

  async function loadVlm() {
    if (!modelSelectionReady || !capture.canMutate() || operationRef.current || pocket.blocked.current) return;
    if (!modelUri || !projectorUri) {
      alert('Model files required', 'Select a model GGUF and its matching mmproj GGUF.');
      return;
    }
    operationRef.current = true;
    setVlmBusy(true);
    setVlmStatus('Loading model. This may take a moment…');
    try {
      await vlmRef.current.load(modelUri, projectorUri, useGpu);
      setVlmStatus(`Loaded (${vlmRef.current.backend}). Ready to describe keyframes.`);
    } catch (error) {
      setVlmStatus(`Load failed: ${formatError(error)}`);
    } finally {
      operationRef.current = false;
      setVlmBusy(false);
    }
  }

  async function toggleCapture() {
    try {
      if (capture.running) capture.stop();
      else await capture.start();
    } catch (error) {
      alert('Could not start capture', formatError(error));
    }
  }

  async function runDataOperation(action: () => Promise<void>) {
    if (!capture.canMutate() || operationRef.current || pocketBusy || pocketOperation) return;
    operationRef.current = true;
    setDataBusy(true);
    try { await action(); }
    catch (error) { alert('Action incomplete', formatError(error)); }
    finally { operationRef.current = false; setDataBusy(false); }
  }

  async function enablePocket() {
    if ((!pocketNative && !iosPocket.supported) || !capture.canMutate() || operationRef.current || pocket.blocked.current || vlmBusy || wifiBusy) return;
    operationRef.current = true; setPocketOperation(true);
    try {
      if (!connected) throw new Error('Connect your glasses and wait until they are ready.');
      if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Allow notifications to use pocket mode');
      }
      if (AppState.currentState !== 'active') throw new Error('Open the app before enabling pocket mode');
      setAutoDescribe(false); capture.stopDescribing();
      if (vlmRef.current.loaded) { await vlmRef.current.unload(); setVlmStatus('Model unloaded. New keyframes will wait for descriptions.'); }
      setPocketMessage('');
      if (Platform.OS === 'ios') {
        // Pocket photos are filtered as they arrive; a GPS watch would not survive the lock screen anyway.
        setGpsEnabled(false);
        await iosPocket.enable();
      } else {
        await pocketNative!.enable(language, forceBle ? 'ble' : 'auto');
        pocket.blocked.current = true;
        await pocket.refresh();
      }
    } catch (error) { alert('Pocket capture', formatError(error)); }
    finally { operationRef.current = false; setPocketOperation(false); }
  }

  async function processPocket() {
    if (!pocketNative || pocketBusy || pocketOperation || !capture.canMutate() || operationRef.current || vlmBusy || wifiBusy) return;
    const native = pocketNative;
    operationRef.current = true; setPocketOperation(true); setAutoDescribe(false);
    let lease: string | undefined;
    try {
      const {photos, token} = await beginPocketImport(); lease = token;
      const result = await importPocketPhotos({
        photos, existing: await loadKeyframes(), active: () => AppState.currentState === 'active',
        acknowledge: (id) => native.acknowledge(token, id),
        createProcessor: () => new KeyframePipeline({analyze: analyzeFrame, discard: async () => {},
          save: saveKeyframe, describe: async (record) => record,
          vlm: {loaded: false, judge: async () => { throw new Error('VLM gate disabled for pocket import'); }},
        }, PIPELINE_OPTIONS),
        onProgress: (done, total) => setPocketMessage(`Processing pocket photos ${done}/${total}`),
      });
      setPocketMessage(`Pocket photos: ${result.kept} kept, ${result.discarded} discarded, ${result.remaining} remaining`);
      await capture.refresh();
    } catch (error) { setPocketMessage(formatError(error)); alert('Pocket capture', formatError(error)); }
    finally {
      try { if (lease) await native.endImport(lease); }
      finally { operationRef.current = false; setPocketOperation(false); await pocket.refresh(); }
    }
  }

  async function createJournal() {
    if (!vlmRef.current.loaded) throw new Error('Load a local model first.');
    journalCancelled.current = false;
    setJournalBusy(true);
    setJournalStatus('Grouping nearby observations into events…');
    try {
      const result = await generateJournal({
        records: await loadKeyframes(), day: journalDay, model: vlmRef.current.modelName, language,
        summarize: (prompt, schema) => vlmRef.current.summarizeRecords(prompt, schema, language),
        active: () => !journalCancelled.current && AppState.currentState === 'active',
        onProgress: (done, total) => setJournalStatus(`Summarizing events ${done}/${total}`),
      });
      await saveJournal(result);
      setJournal(result);
      setJournalEntriesShown(20);
      setJournalStatus(`Saved ${result.entries.length} event(s).`);
    } catch (error) { setJournalStatus(formatError(error)); throw error; }
    finally { setJournalBusy(false); }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <View accessibilityLabel={t('Language settings')} style={styles.languageRow}>
            <Text style={styles.languageLabel}>Language</Text>
            {(['en', 'zh'] as const).map((option) => <Pressable key={option}
              accessibilityRole="button" accessibilityState={{selected: language === option, disabled: !languageReady || languageSaving}}
              disabled={!languageReady || languageSaving} onPress={() => void changeLanguage(option)}
              style={[styles.languageButton, language === option && styles.languageSelected]}>
              <Text translateText={false} style={[styles.languageText, language === option && styles.languageTextSelected]}>
                {option === 'en' ? 'English' : '中文'}
              </Text>
            </Pressable>)}
          </View>
          <View style={styles.hero}>
            <Text style={styles.eyebrow}>GLIMPSE · MENTRA LIVE</Text>
            <Text style={styles.title}>From keyframes to daily context</Text>
            <Text style={styles.subtitle}>
              Capture photos from your glasses, keep keyframes, and describe scenes locally on your phone.
            </Text>
          </View>

          <Card title="1 · Connect glasses" badge={connectionLabel}>
            {!mentra.glasses.connected ? (
              <>
                <ActionButton
                  disabled={scanBusy || mentra.scan.active || mentra.busy || dataBusy}
                  label={mentra.scan.active ? 'Scanning…' : scanBusy ? 'Preparing scan…' : 'Scan for Mentra Live'}
                  onPress={() => void scan()}
                />
                <Text accessibilityLiveRegion="polite" style={styles.note}>{scanFeedback}</Text>
                {mentra.scan.devices.map((device) => {
                  const connecting = connectingId === device.id;
                  const blocked = dataBusy || connectingId !== null;
                  return (
                    <Pressable
                      key={device.id}
                      accessibilityRole="button"
                      accessibilityState={{busy: connecting, disabled: blocked}}
                      disabled={blocked}
                      style={({pressed}) => [
                        styles.deviceRow,
                        (pressed || connecting) && styles.deviceRowActive,
                        blocked && !connecting && styles.disabled,
                      ]}
                      onPress={() => connectTo(device)}>
                      <View style={{flex: 1}}>
                        <Text translateText={false} style={styles.deviceName}>{device.name || 'Mentra Live'}</Text>
                        <Text style={connecting ? styles.deviceStatusActive : styles.muted}>
                          {connecting ? 'Connecting…' : device.rssi ? `Signal ${device.rssi} dBm` : 'Tap to connect'}
                        </Text>
                      </View>
                      {connecting ? <ActivityIndicator color="#2B7B59" /> : <Text style={styles.chevron}>›</Text>}
                    </Pressable>
                  );
                })}
              </>
            ) : (
              <View style={styles.inline}>
                <View style={styles.connectedDot} />
                <Text style={styles.body}>{connected ? 'Mentra Live is ready' : 'Waiting for glasses to start…'}</Text>
                <Pressable disabled={dataBusy} onPress={() => void mentra.disconnect().catch((error) => alert('Disconnect failed', formatError(error)))}>
                  <Text style={styles.link}>Disconnect</Text>
                </Pressable>
              </View>
            )}
            {mentra.glasses.connected ? (
              <>
                <Text style={styles.note}>{mentra.glasses.battery.level === null ? 'Glasses battery: unknown'
                  : `Glasses battery: ${mentra.glasses.battery.level}%${mentra.glasses.battery.charging ? ' (charging)' : ''}`}</Text>
                <Text style={styles.note}>Glasses Wi-Fi: {mentra.glasses.wifi.state === 'connected' ? mentra.glasses.wifi.ssid : t('Not connected')}. Keep your phone on the same reachable network.</Text>
                <TextInput accessibilityLabel="Glasses Wi-Fi network" placeholder="Wi-Fi network (SSID)" value={wifiSsid} onChangeText={setWifiSsid} autoCapitalize="none" autoCorrect={false} editable={!wifiBusy && !capture.busy} style={styles.textInput} />
                <TextInput accessibilityLabel="Glasses Wi-Fi password" placeholder="Wi-Fi password" value={wifiPassword} onChangeText={setWifiPassword} secureTextEntry autoCapitalize="none" editable={!wifiBusy && !capture.busy} style={styles.textInput} />
                <ActionButton label={wifiBusy ? 'Connecting to Wi-Fi…' : 'Connect glasses to Wi-Fi'} disabled={!connected || wifiBusy || capture.busy || dataBusy || !wifiSsid.trim()} onPress={() => {
                  if (operationRef.current) return;
                  operationRef.current = true;
                  setWifiBusy(true);
                  void BluetoothSdk.sendWifiCredentials(wifiSsid.trim(), wifiPassword)
                    .then(() => setWifiPassword(''))
                    .catch((error) => alert('Wi-Fi setup failed', formatError(error)))
                    .finally(() => { operationRef.current = false; setWifiBusy(false); });
                }} />
              </>
            ) : null}
          </Card>

          {mentra.error ? <Text style={styles.note}>{String(mentra.error)}</Text> : null}
          <Card title="2 · Auto capture" badge="30 s target">
            <Text style={styles.body}>{capture.status}</Text>
            <View style={styles.statsRow}>
              <Stat label="Received" value={capture.stats.captured} />
              <Stat label="Kept" value={capture.stats.kept} />
              <Stat label="Discarded" value={capture.stats.discarded} />
              <Stat label="Errors" value={capture.stats.errors} />
            </View>
            <ActionButton
              danger={capture.running}
              disabled={iosPocket.busy || capture.phase === 'stopping' || capture.phase === 'faulted' || (!capture.busy && (!connected || vlmBusy || wifiBusy || dataBusy || (useVlmGate && capture.describing)))}
              label={capture.phase === 'faulted' ? 'Capture error: restart app' : capture.phase === 'stopping' ? 'Finishing…' : capture.running ? 'Stop capture' : 'Start auto capture'}
              onPress={() => void toggleCapture()}
            />
            <View style={styles.inline}>
              <Text style={[styles.body, {flex: 1}]}>Force BLE transfer (testing)</Text>
              <Switch value={forceBle} onValueChange={setForceBle} disabled={capture.busy || dataBusy} />
            </View>
            <View style={styles.inline}>
              <Text style={[styles.body, {flex: 1}]}>Attach phone GPS to new photos</Text>
              <Switch value={gpsEnabled} disabled={capture.busy || dataBusy} onValueChange={(enabled) => {
                if (!enabled) { setGpsEnabled(false); return; }
                void Location.requestForegroundPermissionsAsync().then((permission) => {
                  setGpsEnabled(permission.granted);
                  if (!permission.granted) alert('Location permission denied', 'Photos can still be captured without location data.');
                }).catch((error) => alert('Location error', formatError(error)));
              }} />
            </View>
            <Text style={styles.note}>
              Keep this app open and the screen unlocked. Descriptions run separately; VLM filtering adds time to each capture. Target: 30 s. Last cycle: {(capture.stats.lastCycleMs / 1000).toFixed(1)} s.
            </Text>
          </Card>

          {Platform.OS === 'android' ? <Card title="Pocket capture" badge={pocket.state.phase}>
            <Text style={styles.note}>Enable while the app is open, then lock your phone. The first short press binds the glasses action button; later presses start or stop capture. Phone vibration: once to start, twice to stop.</Text>
            <Text style={styles.body}>{pocketSupported ? pocket.state.message : 'Install the updated Android build to use pocket mode'}</Text>
            <Text style={styles.note}>Saved this run: {pocket.state.saved}</Text>
            {pocketMessage ? <Text style={styles.body}>{pocketMessage}</Text> : null}
            {pocket.state.active || pocket.state.starting ? <>
              <ActionButton label={pocket.state.phase === 'capturing' ? 'Stop pocket capture' : 'Start pocket capture'}
                disabled={!['armed', 'capturing'].includes(pocket.state.phase)} onPress={() => void pocketNative?.toggle().catch((error) => alert('Pocket capture', formatError(error)))} />
              <ActionButton label="Exit pocket mode" disabled={pocket.state.phase === 'stopping'}
                onPress={() => void pocketNative?.disable().catch((error) => alert('Pocket capture', formatError(error)))} />
            </> : <ActionButton label={pocketOperation ? 'Working…' : 'Enable pocket mode'}
              disabled={!pocketSupported || !pocket.ready || pocketOperation || dataOperationBusy || !connected || capture.busy || capture.describing || vlmBusy || wifiBusy || pocket.state.phase === 'faulted'}
              onPress={() => void enablePocket()} />}
            <ActionButton label="Process pocket photos" disabled={!pocketSupported || pocketBusy || pocketOperation || dataOperationBusy || capture.busy || capture.describing || vlmBusy || wifiBusy}
              onPress={() => void processPocket()} />
            {pocket.state.phase === 'faulted' && !pocket.state.active ? <ActionButton label="Reset pocket fault"
              onPress={() => alert('Restart glasses first', 'Power off and restart the glasses before resetting. This prevents overlap with an unfinished camera request.', [
                {text: 'Cancel', style: 'cancel'}, {text: 'Glasses restarted', onPress: () => void pocketNative?.resetFault().then(pocket.refresh).catch((error) => alert('Pocket capture', formatError(error)))},
              ])} /> : null}
            <Text style={styles.note}>Pilot limit: 12 hours per run; 2,000 raw photos or 1 GB pending storage. Stops below 512 MB free. GPS and model inference are off in pocket mode. Exit pocket mode before processing photos. Force-closing the app or losing the glasses connection ends pocket mode.</Text>
            <Text style={styles.note}>Pocket mode exits after 2 hours without capturing.</Text>
          </Card> : null}

          {Platform.OS === 'ios' && iosPocket.supported ? <Card title="Pocket capture" badge={iosPocket.state.phase}>
            <Text style={styles.note}>Enable while the app is open, then lock your phone. The first short press binds the glasses action button; later presses start or stop capture. The location arrow keeps the app running while locked; location is not saved.</Text>
            <Text style={styles.body}>{iosPocket.state.message}</Text>
            <Text style={styles.note}>Photos this run: {iosPocket.state.saved}</Text>
            {pocketMessage ? <Text style={styles.body}>{pocketMessage}</Text> : null}
            {iosPocket.state.active ? <>
              <ActionButton label={iosPocket.state.phase === 'capturing' ? 'Stop pocket capture' : 'Start pocket capture'}
                disabled={!['armed', 'capturing'].includes(iosPocket.state.phase)} onPress={iosPocket.toggle} />
              <ActionButton label="Exit pocket mode" disabled={iosPocket.state.phase === 'stopping' || iosPocket.state.phase === 'preparing'}
                onPress={() => void iosPocket.disable()} />
            </> : <ActionButton label={pocketOperation ? 'Working…' : 'Enable pocket mode'}
              disabled={pocketOperation || dataOperationBusy || !connected || capture.busy || capture.describing || vlmBusy || wifiBusy}
              onPress={() => void enablePocket()} />}
            <Text style={styles.note}>Pilot limit: 12 hours per run. Photos are filtered and saved as keyframes during capture; GPS and model inference are off in pocket mode. Swiping the app away, turning off location access or losing the glasses connection ends pocket mode.</Text>
            <Text style={styles.note}>Pocket mode exits after 2 hours without capturing.</Text>
          </Card> : null}

          <Card title="3 · Scene descriptions" badge={vlmRef.current.loaded ? 'Enabled' : 'Visual filter only'}>
            <Text style={styles.body}>{vlmStatus}</Text>
            <Text style={styles.note}>{capture.descriptionStatus}</Text>
            <View style={styles.inline}>
              <Text style={[styles.body, {flex: 1}]}>Auto-describe saved photos</Text>
              <Switch value={autoDescribe} onValueChange={setAutoDescribe} disabled={dataBusy || vlmBusy} />
            </View>
            <View style={styles.modelRow}>
              <FileButton
                disabled={!modelSelectionReady || capture.busy || capture.describing || vlmBusy || dataBusy}
                label={modelName || (modelUri ? shortName(modelUri) : 'Select model GGUF')}
                onPress={() => void chooseModel('model').catch((error) => alert('Selection failed', formatError(error)))}
              />
              <FileButton
                disabled={!modelSelectionReady || capture.busy || capture.describing || vlmBusy || dataBusy}
                label={projectorName || (projectorUri ? shortName(projectorUri) : 'Select mmproj')}
                onPress={() => void chooseModel('projector').catch((error) => alert('Selection failed', formatError(error)))}
              />
            </View>
            <Text style={styles.note}>{!modelSelectionReady ? 'Restoring saved models…' : modelName && projectorName
              ? 'Your model pair is saved and will be selected next time. Tap below to load it.'
              : 'Selected models are stored in the app and remembered after restart.'}</Text>
            <ActionButton
              disabled={!modelSelectionReady || vlmBusy || capture.busy || capture.describing || dataBusy}
              label={vlmBusy ? 'Loading…' : 'Load local VLM'}
              onPress={() => void loadVlm()}
            />
            {vlmRef.current.loaded ? <ActionButton label="Unload model" disabled={vlmBusy || capture.busy || capture.describing || dataBusy} onPress={() => {
              if (operationRef.current || !capture.canMutate()) return;
              operationRef.current = true;
              setVlmBusy(true);
              void vlmRef.current.unload()
                .then(() => setVlmStatus('Model unloaded. New keyframes will wait for descriptions.'))
                .catch((error) => setVlmStatus(formatError(error)))
                .finally(() => { operationRef.current = false; setVlmBusy(false); });
            }} /> : null}
            <View style={styles.inline}>
              <Text style={[styles.body, {flex: 1}]}>GPU acceleration (reload model)</Text>
              <Switch value={useGpu} onValueChange={setUseGpu} disabled={vlmBusy || capture.busy || capture.describing || dataBusy} />
            </View>
            <View style={styles.inline}>
              <Text style={[styles.body, {flex: 1}]}>VLM filtering (extra inference)</Text>
              <Switch value={useVlmGate} onValueChange={setUseVlmGate} disabled={capture.busy || capture.describing || dataBusy} />
            </View>
            <ActionButton
              disabled={!vlmRef.current.loaded || vlmBusy || capture.busy || dataBusy}
              label={capture.describing ? 'Pause descriptions' : `Describe / retry (${capture.keyframes.filter((frame) => frame.description?.status !== 'complete').length})`}
              onPress={() => capture.describing ? (setAutoDescribe(false), capture.stopDescribing()) : void capture.describePending().catch((error) => alert('Description failed', formatError(error)))}
            />
            {vlmBusy ? <ActivityIndicator color="#174A36" style={{marginTop: 12}} /> : null}
            <Text style={styles.note}>
              Capture works without a model. Android uses CPU by default; GPU performance varies. Use a matching model and mmproj, with space available to import both files.
            </Text>
          </Card>

          <Card title="4 · Daily journal" badge="Local draft">
            <Text style={styles.note}>Similar nearby scenes form events with representative photos. Time ranges show observations, not continuous activity. Dates use your phone time zone.</Text>
            <TextInput accessibilityLabel="Journal date" value={journalDay} onChangeText={setJournalDay} placeholder="YYYY-MM-DD" editable={!dataBusy} style={styles.textInput} />
            <Text style={styles.body}>{journalStatus}</Text>
            <ActionButton label={dataBusy ? 'Working…' : 'Generate and save journal'} disabled={capture.busy || capture.describing || vlmBusy || wifiBusy || dataBusy || !vlmRef.current.loaded} onPress={() => void runDataOperation(createJournal)} />
            {journalBusy ? <ActionButton label="Cancel generation" onPress={() => { journalCancelled.current = true; vlmRef.current.cancelCurrent(); }} /> : null}
            {journal ? <>
              <Text style={styles.body}>{journal.day} · {journal.entries.length} event(s)</Text>
              <Text style={styles.note}>{journal.omittedFrames} awaiting description{journal.version === 2 ? ` · ${journal.excludedFrames ?? 0} uninformative descriptions omitted` : ''}. Original photos are kept.</Text>
              {journalView !== journal ? <Text style={styles.note}>Preview in the selected language. Generate again to save a journal in this language.</Text> : null}
              {journalView?.overview ? <View style={styles.journalOverview}>
                <Text style={styles.frameTime}>Day overview</Text>
                <Text translateText={false} style={styles.body}>{journalView.overview}</Text>
              </View> : null}
              <Text style={styles.note}>Drafts may contain recognition errors. Check the source photos.</Text>
              {(journalView ?? journal).entries.slice(0, journalEntriesShown).map((entry, index) => <JournalEventCard
                key={`${journal.generatedAt}-${index}`} entry={entry}
                onOpenPhoto={(photo) => { setPreviewError(false); setPreviewFrame(photo); }} />)}
              {journal.entries.length > journalEntriesShown ? <ActionButton label="Show more events"
                onPress={() => setJournalEntriesShown((count) => count + 20)} /> : null}
            </> : null}
          </Card>
          <Card title="5 · Data management" badge={`${capture.keyframes.length} photos`}>
            <Text style={styles.note}>Export descriptions, GPS, and the current journal to a folder. Photos are optional. Capture stops at 10,000 photos or below 256 MB free space.</Text>
            <ActionButton label="Export JSON" disabled={capture.busy || capture.describing || dataBusy || vlmBusy || wifiBusy} onPress={() => void runDataOperation(async () => exportData(await loadKeyframes(), journal, false))} />
            <ActionButton label="Export photos + JSON" disabled={capture.busy || capture.describing || dataBusy || vlmBusy || wifiBusy} onPress={() => void runDataOperation(async () => exportData(await loadKeyframes(), journal, true))} />
          </Card>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent keyframes</Text>
            <Text style={styles.muted}>{capture.keyframes.length} photos</Text>
          </View>
          <View style={styles.selectionToolbar}>
            {selectingPhotos ? <>
              <Text style={styles.frameReason}>{selectedPhotos.length} selected · {capture.keyframes.length} total</Text>
              <Text style={styles.note}>Select all includes photos not yet shown below.</Text>
              <View style={styles.selectionActions}>
                <Pressable accessibilityRole="button" disabled={photoActionsBusy}
                  onPress={() => setSelectedPhotoUris(new Set(capture.keyframes.map((frame) => frame.uri)))}>
                  <Text style={styles.selectionLink}>Select all</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={photoActionsBusy} onPress={() => setSelectedPhotoUris(new Set())}>
                  <Text style={styles.selectionLink}>Clear selection</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={photoActionsBusy}
                  onPress={() => { setSelectingPhotos(false); setSelectedPhotoUris(new Set()); }}>
                  <Text style={styles.selectionLink}>Cancel</Text>
                </Pressable>
              </View>
              <ActionButton danger label={`Delete selected (${selectedPhotos.length})`}
                disabled={photoActionsBusy || selectedPhotos.length === 0}
                onPress={() => confirmPhotoDeletion(selectedPhotos.map((frame) => frame.uri))} />
            </> : <ActionButton label="Select photos" disabled={photoActionsBusy || capture.keyframes.length === 0}
              onPress={() => { setSelectedPhotoUris(new Set()); setSelectingPhotos(true); }} />}
          </View>
          {capture.keyframes.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No keyframes yet</Text>
              <Text style={styles.muted}>The first sharp photo will be saved automatically.</Text>
            </View>
          ) : (
            capture.keyframes.slice(0, visiblePhotos).map((frame) => (
              <View key={`${frame.requestId}-${frame.createdAt}`} style={[styles.frameCard, selectingPhotos && selectedPhotoUris.has(frame.uri) && styles.selectedFrame]}>
                <Pressable
                  accessibilityRole={selectingPhotos ? 'checkbox' : 'button'}
                  accessibilityState={selectingPhotos ? {checked: selectedPhotoUris.has(frame.uri), disabled: photoActionsBusy} : undefined}
                  disabled={selectingPhotos && photoActionsBusy}
                  accessibilityLabel={selectingPhotos ? `Select photo: ${new Date(frame.createdAt).toLocaleString(locale)}` : `View photo: ${new Date(frame.createdAt).toLocaleString(locale)}`}
                  onPress={() => { if (selectingPhotos) togglePhotoSelection(frame.uri); else { setPreviewError(false); setPreviewFrame(frame); } }}>
                  <Image source={{uri: frame.uri}} style={styles.frameImage} />
                  <Text style={styles.previewHint}>{selectingPhotos ? (selectedPhotoUris.has(frame.uri) ? '☑ Selected' : '☐ Select') : 'Tap to view'}</Text>
                </Pressable>
                <View style={styles.frameMeta}>
                  <Text style={styles.frameTime}>{new Date(frame.createdAt).toLocaleString(locale)}</Text>
                  <Text style={styles.frameReason}>{englishCaptureReason(frame.reason)}</Text>
                  <Text style={styles.note}>Timestamp: {frame.timestampSource === 'phone-request' ? 'Phone capture request' : 'Legacy processing time'}</Text>
                  <Text style={styles.note}>GPS: {frame.location?.status === 'available' ? `${frame.location.fix.latitude.toFixed(4)}, ${frame.location.fix.longitude.toFixed(4)} ±${Math.round(frame.location.fix.accuracyM)}m` : frame.location?.status ?? 'Not recorded'}</Text>
                  {frame.description?.status === 'complete' ? (
                    <View style={{gap: 3}}>
                      <Text style={styles.frameReason}>Place: {frame.description.scene.place ?? 'Unknown'}</Text>
                      <Text style={styles.frameReason}>Activity: {frame.description.scene.activity ?? 'Unknown'}</Text>
                      <Text style={styles.frameReason}>Objects: {frame.description.scene.objects.join(', ') || 'Not identified'}</Text>
                      <Text style={styles.frameReason}>People visible: {frame.description.scene.peopleVisible === null ? 'Unknown' : frame.description.scene.peopleVisible ? 'Yes' : 'No'}</Text>
                    </View>
                  ) : <Text style={styles.note}>{frame.description?.status === 'failed' ? `Description failed; retry: ${englishError(frame.description.error)}` : 'Awaiting description. Load a model to continue.'}</Text>}
                  <Text style={styles.muted}>
                    Novelty {(frame.visualNovelty * 100).toFixed(0)}%
                    {frame.confidence === undefined
                      ? ''
                      : ` · VLM ${(frame.confidence * 100).toFixed(0)}%`}
                  </Text>
                  {!selectingPhotos ? <Pressable accessibilityRole="button" disabled={photoActionsBusy}
                    onPress={() => confirmPhotoDeletion([frame.uri])}><Text style={styles.link}>Delete</Text></Pressable> : null}
                </View>
              </View>
            ))
          )}
          {capture.keyframes.length > visiblePhotos ? <ActionButton label="Show more photos"
            onPress={() => setVisiblePhotos((count) => count + 12)} /> : null}
        </ScrollView>
        <Modal
          visible={previewFrame !== null}
          animationType="fade"
          presentationStyle="fullScreen"
          onRequestClose={() => setPreviewFrame(null)}>
          <SafeAreaProvider style={styles.previewBackground}>
            <SafeAreaView style={styles.previewBackground}>
              <View style={styles.previewHeader}>
                <Text style={styles.previewTitle}>
                  {previewFrame ? new Date(previewFrame.createdAt).toLocaleString(locale) : ''}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close photo"
                  onPress={() => setPreviewFrame(null)} style={styles.previewClose}>
                  <Text style={styles.previewCloseText}>Close</Text>
                </Pressable>
              </View>
              {previewError ? (
                <View style={styles.previewError}>
                  <Text style={styles.previewTitle}>Could not load this photo. Close and try again.</Text>
                </View>
              ) : previewFrame ? (
                <Image key={previewFrame.uri} source={{uri: previewFrame.uri}}
                  accessibilityLabel="Keyframe photo" resizeMode="contain" style={styles.previewImage}
                  onError={() => setPreviewError(true)} />
              ) : null}
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function JournalEventCard({entry, onOpenPhoto}: {entry: JournalEntry; onOpenPhoto: (photo: JournalSource) => void}) {
  const {locale} = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(12);
  const sources = entry.sourceFrames ?? entry.evidence;
  const time = (value: number) => new Date(value).toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit'});
  const photoButton = (photo: JournalSource) => <Pressable key={photo.requestId} accessibilityRole="button"
    accessibilityLabel={`View photo taken at ${time(photo.createdAt)}`} onPress={() => onOpenPhoto(photo)}>
    <Image source={{uri: photo.uri}} style={styles.journalPhoto} />
  </Pressable>;
  return <View style={styles.journalEvent}>
    <Text style={styles.frameTime}>Observed {time(entry.startAt)}{entry.endAt !== entry.startAt ? `–${time(entry.endAt)}` : ''}</Text>
    <Text translateText={false} style={styles.body}>{entry.summary}</Text>
    <Text style={styles.note}>{entry.summarySource === 'observations' ? 'Observation summary' : 'Model draft'} · {sources.length} source photo(s) · {entry.evidence.length} representative(s)</Text>
    <View style={styles.journalPhotos}>{entry.evidence.map(photoButton)}</View>
    {sources.length > entry.evidence.length ? <>
      <Pressable accessibilityRole="button" accessibilityState={{expanded}} style={styles.journalExpand}
        onPress={() => setExpanded((value) => !value)}>
        <Text style={styles.frameReason}>{expanded ? 'Hide source photos' : `View all ${sources.length} source photos`}</Text>
      </Pressable>
      {expanded ? <>
        <View style={styles.journalPhotos}>{sources.slice(0, visibleCount).map(photoButton)}</View>
        {sources.length > visibleCount ? <ActionButton label="Show more photos" onPress={() => setVisibleCount((count) => count + 12)} /> : null}
      </> : null}
    </> : null}
  </View>;
}

function Card(props: {badge: string; children: React.ReactNode; title: string}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{props.title}</Text>
        <Text style={styles.badge}>{props.badge}</Text>
      </View>
      {props.children}
    </View>
  );
}

function ActionButton(props: {
  danger?: boolean;
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={props.disabled}
      onPress={props.onPress}
      style={({pressed}) => [
        styles.actionButton,
        props.danger && styles.dangerButton,
        props.disabled && styles.disabled,
        pressed && styles.pressed,
      ]}>
      <Text style={styles.actionButtonText}>{props.label}</Text>
    </Pressable>
  );
}

function FileButton(props: {label: string; onPress: () => void; disabled?: boolean}) {
  return (
    <Pressable disabled={props.disabled} onPress={props.onPress} style={[styles.fileButton, props.disabled && styles.disabled]}>
      <Text numberOfLines={1} style={styles.fileButtonText}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function Stat(props: {label: string; value: number}) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{props.value}</Text>
      <Text style={styles.statLabel}>{props.label}</Text>
    </View>
  );
}

async function ensureBluetoothPermissions() {
  if (Platform.OS !== 'android') return true;
  const api = Number(Platform.Version);
  const permissions = [
    PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    ...(api >= 31 ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] : []),
    ...(api >= 33 ? [PermissionsAndroid.PERMISSIONS.NEARBY_WIFI_DEVICES] : []),
  ];
  const result = await PermissionsAndroid.requestMultiple(permissions);
  return permissions.every((permission) => result[permission] === PermissionsAndroid.RESULTS.GRANTED);
}

function shortName(uri: string) {
  const value = decodeURIComponent(uri.split('/').pop() ?? uri);
  return value.length > 28 ? `${value.slice(0, 25)}…` : value;
}

function formatError(error: unknown) {
  return englishError(error);
}

const styles = StyleSheet.create({
  languageRow: {flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'},
  languageLabel: {color: '#344B40', fontSize: 13, marginRight: 'auto'},
  languageButton: {borderWidth: 1, borderColor: '#C8D7CB', borderRadius: 12, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center'},
  languageSelected: {backgroundColor: '#174A36', borderColor: '#174A36'},
  languageText: {color: '#174A36', fontSize: 14, fontWeight: '600'},
  languageTextSelected: {color: '#FFFFFF'},
  safeArea: {flex: 1, backgroundColor: '#F2F0E9'},
  content: {padding: 18, paddingBottom: 48, gap: 14},
  hero: {paddingHorizontal: 4, paddingVertical: 16},
  eyebrow: {color: '#2B7B59', fontSize: 12, fontWeight: '800', letterSpacing: 1.8},
  title: {color: '#10281F', fontSize: 32, fontWeight: '800', lineHeight: 39, marginTop: 8},
  subtitle: {color: '#5A6B63', fontSize: 15, lineHeight: 23, marginTop: 10},
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E4E0D5',
    borderRadius: 20,
    borderWidth: 1,
    gap: 13,
    padding: 17,
  },
  cardHeader: {alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 8},
  cardTitle: {color: '#163126', fontSize: 17, fontWeight: '700', flex: 1},
  badge: {
    backgroundColor: '#E8F2EC',
    borderRadius: 99,
    color: '#2B6A4E',
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
    flexShrink: 0,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  body: {color: '#344B40', fontSize: 14, lineHeight: 21},
  muted: {color: '#78847E', fontSize: 12, lineHeight: 18},
  textInput: {borderWidth: 1, borderColor: '#DDDACE', borderRadius: 10, padding: 12, color: '#203A2E'},
  note: {color: '#78847E', fontSize: 12, lineHeight: 18},
  actionButton: {
    alignItems: 'center',
    backgroundColor: '#174A36',
    borderRadius: 13,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  dangerButton: {backgroundColor: '#A94338'},
  actionButtonText: {color: '#FFFFFF', fontSize: 15, fontWeight: '700'},
  disabled: {opacity: 0.4},
  pressed: {opacity: 0.8},
  deviceRow: {
    alignItems: 'center',
    borderColor: '#E8E5DC',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  deviceRowActive: {backgroundColor: '#E6F2EC', borderColor: '#2B7B59'},
  deviceStatusActive: {color: '#2B7B59', fontSize: 12, fontWeight: '700', lineHeight: 18},
  deviceName: {color: '#203A2E', fontSize: 15, fontWeight: '600'},
  chevron: {color: '#2B7B59', fontSize: 26},
  inline: {alignItems: 'center', flexDirection: 'row', gap: 9},
  connectedDot: {backgroundColor: '#2EAF72', borderRadius: 99, height: 9, width: 9},
  link: {color: '#2B7B59', fontSize: 13, fontWeight: '700', marginLeft: 'auto'},
  statsRow: {flexDirection: 'row', gap: 7},
  stat: {backgroundColor: '#F5F5F0', borderRadius: 12, flex: 1, padding: 9},
  statValue: {color: '#17382A', fontSize: 20, fontWeight: '800'},
  statLabel: {color: '#718078', fontSize: 10, marginTop: 3},
  modelRow: {flexDirection: 'row', gap: 8},
  fileButton: {
    backgroundColor: '#F5F5F0',
    borderColor: '#DDDACE',
    borderRadius: 11,
    borderWidth: 1,
    flex: 1,
    padding: 11,
  },
  fileButtonText: {color: '#365348', fontSize: 12, fontWeight: '600'},
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingHorizontal: 4,
  },
  sectionTitle: {color: '#173328', fontSize: 20, fontWeight: '800'},
  empty: {
    alignItems: 'center',
    backgroundColor: '#E8E5DC',
    borderRadius: 18,
    gap: 5,
    padding: 30,
  },
  emptyTitle: {color: '#506159', fontSize: 15, fontWeight: '700'},
  frameCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E4E0D5',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  frameImage: {backgroundColor: '#D7D8D0', height: 108, width: 130},
  journalOverview: {backgroundColor: '#EDF4EF', borderRadius: 12, padding: 12, gap: 6},
  journalEvent: {borderTopWidth: 1, borderColor: '#E4E0D5', paddingTop: 14, gap: 8},
  journalPhotos: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  journalPhoto: {width: 72, height: 60, borderRadius: 6, backgroundColor: '#E4E0D5'},
  journalExpand: {minHeight: 44, justifyContent: 'center'},
  previewHint: {color: '#365348', fontSize: 12, textAlign: 'center', paddingVertical: 8},
  previewBackground: {flex: 1, backgroundColor: '#101010'},
  previewHeader: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8},
  previewTitle: {flexShrink: 1, color: '#EEEEEE', fontSize: 14},
  previewClose: {marginLeft: 'auto', minHeight: 48, minWidth: 64, alignItems: 'center', justifyContent: 'center'},
  previewCloseText: {color: '#FFFFFF', fontSize: 16, fontWeight: '700'},
  previewImage: {flex: 1, width: '100%'},
  previewError: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24},
  selectionToolbar: {gap: 10, marginBottom: 16},
  selectionActions: {flexDirection: 'row', flexWrap: 'wrap', gap: 18},
  selectionLink: {color: '#2B7B59', fontSize: 15, fontWeight: '700', paddingVertical: 10},
  selectedFrame: {borderColor: '#008577', backgroundColor: '#E4F2ED', borderWidth: 2},
  frameMeta: {flex: 1, gap: 5, justifyContent: 'center', padding: 12},
  frameTime: {color: '#1F3E31', fontSize: 13, fontWeight: '700'},
  frameReason: {color: '#53665D', fontSize: 12, lineHeight: 17},
});
