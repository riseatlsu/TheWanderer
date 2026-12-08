import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Viewport } from './Viewport.tsx'
import { defaultLayers } from './artwork.ts'
import { markerAlignment } from './coordinates.ts'
import { ART_BYTES_LIMIT, parseRecording } from './contract.ts'
import type { SessionEvent, Source } from './contract.ts'
import { Visualization, connectLive, playRecording } from './data.ts'
import { demoEvents } from './demo.ts'
import { Button } from './components/ui/button.tsx'
import { Checkbox } from './components/ui/checkbox.tsx'
import { Input } from './components/ui/input.tsx'
import { NativeSelect } from './components/ui/native-select.tsx'
import { SourceBadge } from './ui.tsx'
import './styles.css'

type SourceMode = 'demo' | 'recorded' | 'live'
type View = 'landing' | 'ar' | '3d'
const sourceNames: Record<Source, string> = {
  demo: 'Demo session', recorded: 'Recorded session', unity: 'Live · Unity only',
  robotstudio: 'Live · RobotStudio', physical: 'Live · Physical GoFa',
}
const layerOptions = {
  validated: { label: 'Validated targets', color: 'bg-validated' },
  transmitted: { label: 'Transmitted targets', color: 'bg-transmitted' },
  feedback: { label: 'TCP feedback', color: 'bg-feedback' },
  workspace: { label: 'Workspace bounds', color: 'bg-workspace' },
}
const controlRow = 'flex flex-wrap items-center gap-x-3 gap-y-1'
const controlLabel = 'inline-flex min-h-11 items-center gap-1.5'
const notice = 'my-3 text-sm text-accent'

const preview = new Visualization()
for (const event of demoEvents) preview.receive(event)

function App() {
  const [view, setView] = useState<View>('landing')
  const [input, setInput] = useState<SourceMode>(() => new URLSearchParams(location.search).get('source') === 'live' ? 'live' : 'demo')
  const [model, setModel] = useState(() => new Visualization())
  const [recording, setRecording] = useState<{ name: string; events: SessionEvent[] }>()
  const [recordingError, setRecordingError] = useState('')
  const [connection, setConnection] = useState({ status: 'Connecting…', connected: false, sessionId: '' })
  const [playbackState, setPlaybackState] = useState<'paused' | 'playing' | 'finished'>('paused')
  const [engineering, setEngineering] = useState(false)
  const [calibration, setCalibration] = useState(false)
  const [expression, setExpression] = useState(false)
  const [layers, setLayers] = useState(defaultLayers)
  const [publishIssue, setPublishIssue] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const player = useRef<ReturnType<typeof playRecording> | undefined>(undefined)
  const latestRead = useRef(0)

  useEffect(() => {
    const next = new Visualization()
    setModel(next)
    setPlaybackState('paused')
    setPublishIssue(null)
    if (input === 'live') return connectLive(next, (status, connected) => {
      const sessionId = next.session?.sessionId ?? ''
      setConnection(previous => previous.status === status && previous.connected === connected &&
        previous.sessionId === sessionId ? previous : { status, connected, sessionId })
    })
    const events = input === 'demo' ? demoEvents : recording?.events
    if (!events) return
    const playback = playRecording(next, events, () => setPlaybackState('finished'))
    player.current = playback
    setPlaybackState(playback.finished ? 'finished' : 'paused')
    return () => {
      playback.pause()
      player.current = undefined
    }
  }, [input, recording])

  const viewing = view !== 'landing'
  useEffect(() => {
    const playback = player.current
    if (!viewing || !playback || playback.finished) return
    playback.play()
    setPlaybackState('playing')
    return () => playback.pause()
  }, [viewing, model])

  useEffect(() => {
    if (!viewing || (!engineering && !expression)) return
    const timer = setInterval(() => setTick(value => value + 1), 200)
    return () => clearInterval(timer)
  }, [viewing, engineering, expression])

  useEffect(() => {
    if (input !== 'live' || !engineering || !viewing) return
    const controller = new AbortController()
    async function poll() {
      try {
        const response = await fetch('/api/health', { signal: controller.signal })
        if (!response.ok) return
        const health = await response.json()
        if (!controller.signal.aborted) {
          setPublishIssue(typeof health.publishIssue === 'string' ? health.publishIssue :
            health.publishingEnabled === false ? 'Unity publishing is disabled.' : null)
        }
      } catch {
        // WebSocket status already reports connectivity.
      }
    }
    void poll()
    const timer = setInterval(poll, 5000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [input, engineering, viewing])

  async function loadRecording(file?: File) {
    if (!file) return
    const read = ++latestRead.current
    try {
      if (file.size > ART_BYTES_LIMIT * 2) throw new Error('Choose a recording smaller than 24 MiB.')
      const events = parseRecording(JSON.parse(await file.text()))
      if (read !== latestRead.current) return
      setRecording({ name: file.name, events })
      setRecordingError('')
      setInput('recorded')
    } catch (error) {
      if (read === latestRead.current) setRecordingError(error instanceof Error ? error.message : 'Could not read this session.')
    }
  }

  function switchInput(value: SourceMode) {
    latestRead.current++
    setInput(value)
    setRecordingError('')
  }

  function restart() {
    const playback = player.current
    if (!playback) return
    playback.restart()
    playback.play()
    setPlaybackState(playback.finished ? 'finished' : 'playing')
  }

  function togglePlayback() {
    const playback = player.current
    if (!playback) return
    if (playbackState === 'playing') {
      playback.pause()
      setPlaybackState('paused')
    } else {
      playback.play()
      setPlaybackState('playing')
    }
  }

  const activeSource = model.session?.data.source
  const sourceLabel = input === 'recorded' ? 'Recorded session' : input === 'demo' ? sourceNames.demo :
    connection.connected && activeSource ? sourceNames[activeSource] : connection.status
  const status = input === 'recorded' ? recording?.name : input === 'live' && activeSource ? connection.status : undefined
  const feedback = model.feedbackState(input === 'live', connection.connected)
  const robot = model.status?.data
  const ai = model.ai?.data
  const hasRecording = input === 'demo' || (input === 'recorded' && recording)
  const showLive = input === 'live' && connection.connected && ['unity', 'robotstudio', 'physical'].includes(activeSource ?? '')

  if (view === 'landing') return <main className="mx-auto max-w-[1500px] px-[clamp(20px,5vw,76px)]">
    <header className="flex min-h-[74px] items-center justify-between gap-3 border-b border-border">
      <span className="font-display text-lg font-semibold tracking-tight">The Wanderer</span>
      <SourceBadge live={showLive}>{sourceLabel}</SourceBadge>
    </header>
    <section className="tablet:grid tablet:min-h-[min(640px,70svh)] tablet:grid-cols-[minmax(285px,0.86fr)_minmax(0,1.14fr)] tablet:items-center tablet:gap-[clamp(10px,3vw,50px)]">
      <div className="pt-9 pb-2 tablet:py-11">
        <p className="mb-4 text-xs font-semibold tracking-[0.14em] text-accent uppercase tablet:mb-5">Robotic art installation</p>
        <h1 className="-ml-[0.04em] mb-5 font-display text-[clamp(2.95rem,14vw,4rem)] leading-[0.92] font-semibold tracking-[-0.055em] tablet:mb-6 tablet:text-[clamp(3.5rem,7vw,6.75rem)]">The<br />Wanderer</h1>
        <p className="mb-6 max-w-[34ch] text-[clamp(1rem,1.3vw,1.22rem)] leading-relaxed text-muted-foreground">The Wanderer explores Mars-inspired terrain autonomously, turning its path into a drawing that a robot can trace.</p>
        <div className="flex flex-wrap gap-2.5">
          <Button onClick={() => setView('ar')}>Enter AR Experience <span aria-hidden="true">↗</span></Button>
          <Button variant="outline" onClick={() => setView('3d')}>Explore in 3D <span aria-hidden="true">→</span></Button>
        </div>
      </div>
      <figure className="relative min-w-0">
        <Viewport mode="preview" model={preview} />
        <figcaption className="absolute right-0 bottom-2 text-xs text-muted-foreground">Demonstration artwork</figcaption>
      </figure>
    </section>
    <footer className="flex items-center gap-3.5 border-t border-border pt-4 pb-6 text-sm">
      <a className="shrink-0" href="/marker.html" aria-label="Open the printable Hiro tracking marker">
        <img className="size-10 rounded-xs bg-white" src="/hiro.png" alt="" />
      </a>
      <div><strong>Find the Hiro marker</strong><p className="mt-0.5 text-muted-foreground">For AR, use the marker at the installation or <a href="/marker.html" className="underline">open the test marker</a> on another screen.</p></div>
    </footer>
  </main>

  return <main className="mx-auto max-w-[1500px] px-[clamp(12px,3vw,42px)] pb-[max(18px,env(safe-area-inset-bottom))]">
    <header className="grid min-h-[60px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 border-b border-border min-[26rem]:gap-3">
      <Button variant="ghost" size="compact" className="justify-self-start pl-0 font-display min-[26rem]:text-base" onClick={() => setView('landing')} aria-label="Back to The Wanderer home"><span aria-hidden="true">←</span> The Wanderer</Button>
      <div className="flex gap-1 self-stretch min-[26rem]:gap-3" aria-label="Viewer">
        <Button variant="tab" size="compact" aria-pressed={view === 'ar'} onClick={() => setView('ar')}>AR</Button>
        <Button variant="tab" size="compact" aria-pressed={view === '3d'} onClick={() => setView('3d')}>3D</Button>
      </div>
      <div className="justify-self-end"><SourceBadge live={showLive} status>{sourceLabel}</SourceBadge></div>
    </header>

    <Viewport key={view} mode={view} model={model} layers={engineering ? layers : undefined}
      showCalibration={engineering && calibration} live={input === 'live'} connected={connection.connected}
      open3D={() => setView('3d')} />

    <section className="flex flex-wrap justify-between gap-x-6 gap-y-1 border-b border-border py-2 text-sm" aria-label="Session controls">
      <div className={controlRow}>
        <label className={controlLabel} htmlFor="input-source">Source</label>
        <NativeSelect id="input-source" value={input} onChange={event => switchInput(event.target.value as SourceMode)}>
          <option value="demo">Demo</option><option value="recorded">Recorded</option><option value="live">Live</option>
        </NativeSelect>
        {input === 'recorded' && <Input aria-label="Load recording" className="w-full max-w-56" type="file"
          accept=".json,application/json" onChange={event => {
            void loadRecording(event.target.files?.[0])
            event.target.value = ''
          }} />}
        {hasRecording && <div className={controlRow}>
          <Button variant="ghost" size="compact" disabled={playbackState === 'finished'} onClick={togglePlayback}>{playbackState === 'playing' ? 'Pause' : 'Play'}</Button>
          <Button variant="ghost" size="compact" onClick={restart}>Restart</Button>
        </div>}
      </div>
      <div className={controlRow}>
        {!engineering && <label className={controlLabel} htmlFor="show-expression">
          <Checkbox id="show-expression" checked={expression} onCheckedChange={value => setExpression(value === true)} />
          AI expression
        </label>}
        <label className={controlLabel} htmlFor="show-engineering">
          <Checkbox id="show-engineering" checked={engineering} onCheckedChange={value => setEngineering(value === true)} />
          Engineering
        </label>
      </div>
    </section>

    {recordingError && <p className={notice} role="alert">{recordingError}</p>}
    {input === 'recorded' && !recording && <p className={notice}>Choose a JSON recording to play.</p>}
    {!engineering && expression && <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{ai?.mood && <strong className="mr-3 text-foreground">{ai.mood}</strong>}{ai?.thought ?? 'No AI expression yet.'}</p>}
    {engineering && <section className="pt-1 text-sm" aria-label="Engineering details">
      <div className={controlRow}>
        {view === 'ar' && <label className={controlLabel} htmlFor="show-calibration">
          <Checkbox id="show-calibration" checked={calibration} onCheckedChange={value => setCalibration(value === true)} />
          Calibration
        </label>}
        {(Object.keys(layers) as (keyof typeof layers)[]).map(key => <label className={controlLabel} key={key} htmlFor={`layer-${key}`}>
          <Checkbox id={`layer-${key}`} checked={layers[key]} onCheckedChange={value => setLayers(previous => ({ ...previous, [key]: value === true }))} />
          <span className={`size-2 shrink-0 rounded-full ${layerOptions[key].color}`} aria-hidden="true" /> {layerOptions[key].label}
        </label>)}
      </div>
      {view === 'ar' && calibration && !markerAlignment.installationAligned &&
        <p className={notice}>Mock alignment</p>}
      {input === 'live' && (publishIssue || robot?.rejectionReason) &&
        <p className={notice} role="status">{[publishIssue, robot?.rejectionReason].filter(Boolean).join(' · ')}</p>}
      <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))] gap-x-8 gap-y-3 [&_dt]:mb-1 [&_dt]:text-muted-foreground [&_dd]:wrap-anywhere">
        <div><dt>Source</dt><dd>{[sourceLabel, status].filter(Boolean).join(' · ')}{input === 'recorded' && activeSource && activeSource !== 'recorded' ? ` · Captured source: ${activeSource}` : ''}</dd></div>
        <div><dt>Controller</dt><dd>{robot?.connectionState ?? 'Unavailable'}</dd></div>
        <div><dt>Transmission</dt><dd>{robot ? (robot.transmissionEnabled ? 'Enabled' : 'Disabled') : 'Unavailable'}</dd></div>
        <div><dt>Target</dt><dd>{robot ? `${robot.targetInsideWorkspace ? 'Inside' : 'Outside'} workspace${robot.holdingLastTarget ? ' · Holding last target' : ''}` : 'Unavailable'}</dd></div>
        <div><dt>TCP feedback</dt><dd>{feedback.label}</dd></div>
        <div><dt>Tracking error</dt><dd>{feedback.errorMm === null ? 'No comparable samples' : `${feedback.errorMm.toFixed(1)} mm`}</dd></div>
        <div><dt>ABB workspace</dt><dd>{model.session?.data.workspace ? 'Configured bounds' : 'Bounds unavailable'}</dd></div>
        <div><dt>AI expression</dt><dd>{[ai?.mood, ai?.thought].filter(Boolean).join(' · ') || 'Unavailable'}</dd></div>
      </dl>
    </section>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
