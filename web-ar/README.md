# The Wanderer WebAR

## Start

Use Node.js 22.18 or newer. From `web-ar/`:

```sh
npm ci
npm run dev
```

For the production build, run `npm run build` and `npm start`. The server defaults to `HOST=127.0.0.1` and `PORT=8787`. Copy `.env.example` to `.env` if you need to configure publishing. Set `PUBLISH_TOKEN` to a private random secret shared with Unity. Keep `.env` out of Git.

For iPhone testing, run the production server and open a second terminal:

```sh
cloudflared tunnel --url http://127.0.0.1:8787
```

Open the generated HTTPS URL in Safari. Run `npm run qr -- 'https://YOUR-URL.trycloudflare.com'` to create `public/site-qr.png`. Use only demo data on the public tunnel. Stop the tunnel and server with Ctrl+C. The tunnel URL changes on restart.

## View and align

- **Demo** starts with sample artwork. **Recorded** opens a complete version 1 JSON event array. **Live** connects to the relay. Append `?source=live` to select Live at startup.
- On an iPad, open `/marker.html` or `/hiro.png`. Zoom until the outside black border measures **120 mm**. Keep a white margin visible and lay the iPad flat. A marker printed at Actual Size also works.
- On the iPhone, tap **Enter AR Experience** and allow the camera. Enable **Engineering → Calibration** to see the Hiro center, a 100 mm ruler along Hiro +X, the ABB base and its labeled axes. Enable **Workspace bounds** to see the session workspace.
- The mock base is at `[0.40, 0, 0]` meters in Hiro coordinates with identity rotation. The ABB conversion is `(x, y, z) → (x, z, -y)`. AR.js uses meters and +Y out of the marker face. For physical setup, measure the pose, update `markerAlignment` in `src/coordinates.ts`, and set `installationAligned` to `true` after verification.

## Connect Unity

Send version 1 JSON arrays to `POST /api/publish` with `Authorization: Bearer <PUBLISH_TOKEN>`. Use ABB-base meters, quaternion order x/y/z/w, and batches under 1 MiB. Start each session at sequence 0 and keep events in order. Retry using the returned `lastSequence`. After a relay restart, replay from sequence 0 or start a new session. The read-only `/ws` endpoint sends a snapshot on connect. `GET /api/health` reports the relay status. Keep ABB and EGM traffic on the robot network.

## Test and troubleshoot

Run `npm test` and `npm run build`. If AR fails, check Safari camera permission and HTTPS. If tracking drops, improve lighting and keep the full marker in view. Back up to see both the marker and the artwork 40 cm away. **Explore in 3D** works without a camera. For a missing live session, check the health endpoint, publisher URL and token.

Hiro assets come from [AR.js 3.4.8](https://github.com/AR-js-org/AR.js/tree/3.4.8/data).
