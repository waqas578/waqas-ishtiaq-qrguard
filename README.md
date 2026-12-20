# QRGuard: A QR-Code Destination Preview and Website Risk-Ranking Web Application

## Project vision
QR codes often open links immediately, which can hide phishing or other malicious sites. QRGuard is a web app that decodes a QR code, shows the destination URL before you visit, and ranks how safe or risky that website looks so you can decide whether to continue.

## Allocated supervisors
- Ivy Wong
- Beta Yip

## Student
Waqas Ishtiaq  
Module: COMP3000HK Computing Project  
Student ID: 20165616 (HKUSPACE) · 10966127 (University of Plymouth)

## Stack
- TypeScript + React (Vite)
- Client-side QR decode with [jsQR](https://github.com/cozmo/jsQR) (image upload + live camera frames)
- `getUserMedia` camera preview (no extra QR camera library)
- Client-side heuristic risk ranking (no external reputation APIs)
- Limited redirect / final-URL checks (browser first; local Vite helper if CORS blocks)
- Vitest for unit tests

## Current milestone
**Sprint 3** — decode via **image upload** or **live camera**, try to follow **http(s) redirects** where it is safe to do so, show the hop chain and final URL, and rank **low / medium / high** with a score breakdown. Destinations are displayed only; the app never opens them automatically.

### How risk ranking works
Ranking is entirely on-device. The decoded text is checked for patterns such as:
- **Scheme:** `https` is preferred; `http` raises medium; `javascript:`, `data:`, and similar schemes raise high
- **Shorteners:** known hosts like `bit.ly` / `t.co` (hides the real site)
- **Host clues:** raw IP addresses, punycode (`xn--`), phishing-style keywords, many subdomains
- **Other:** `@` userinfo tricks, odd ports, very long or heavily encoded payloads
- **Redirects (when the check works):** hop to a different host, final `http` URL, https→http downgrade, many hops, and the same host/scheme checks on the **final** URL

Each signal has a small point value. The UI shows **score / 100** and ties every reason to its signal. A few stacked medium signals can raise the rank to high. This is a teaching heuristic, not a full security scan — always read the destination before visiting.

### Redirect checks and CORS
If the decoded destination is `http` or `https`, QRGuard tries to follow redirects (limited hops, short timeout, no cookies, no automatic navigation).

Browsers often **block** reading another site’s redirect `Location` header (CORS). In that case:
1. During `npm run dev` or `npm run preview`, a **local helper** on the Vite server can follow the chain instead.
2. If the helper is not available (for example a static production build), the app **fails closed**: it shows a clear message, still ranks the decoded text, and does not open the link.

The helper only runs on the local Vite server. It fetches `http(s)` only, skips private/loopback addresses (except the built-in `/demo-redirect/` pages), uses timeouts and a small size cap, and does not send credentials. No API keys are used.

## How to run locally

Requirements: Node.js 20+ and npm.

```bash
git clone https://github.com/waqas578/waqas-ishtiaq-qrguard.git
cd waqas-ishtiaq-qrguard
npm install
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`). Upload a QR code image, or use **Start camera** to scan a printed/on-screen code. The app shows the decoded text, any redirect hops it could follow, and a risk rank; it does not navigate away.

### Camera / HTTPS note

Browsers usually allow `getUserMedia` only on **HTTPS** or **localhost**. Desktop demo on `http://localhost:5173` is fine. For a phone on the LAN, plain `http://192.168.x.x` often blocks the camera — use an HTTPS tunnel (e.g. Cloudflare Tunnel / ngrok) or stick to desktop localhost for the viva.

## How to demo

1. Run `npm run dev` and open the local URL on the laptop. Prefer `http://localhost:5173` so the redirect fixture matches.
2. **Upload path:** drag a file from `public/demo-fixtures/` onto the drop zone (or click to browse).
3. Expected upload results:
   - `url-demo.png` → `https://example.com/qrguard-demo` · **low** risk. Redirect check may succeed or fail closed if the network/CORS blocks it; the rank still appears.
   - `text-payload.png` → `QRGuard demo text payload` · **low** (plain text; no redirect check)
   - `mailto-demo.png` → `mailto:demo@example.com` · **medium** (odd scheme; no redirect check)
   - `high-risk-demo.png` → `javascript:alert('QRGuard-demo')` · **high** (dangerous scheme)
   - `http-demo.png` → `http://example.com/` · **medium** (plain http)
   - `redirect-demo.png` → `http://localhost:5173/demo-redirect/start` · hop chain through `/demo-redirect/hop` to `https://example.com/qrguard-redirect-final`. Expect **medium** (starts on http, and the host changes). If Vite printed a different port, this fixture will not match — use the port shown in the terminal, or re-run on 5173.
   - `no-qr.png` → clear error (“No QR code found…”)
4. Confirm the destination is **not** opened. Copy text is optional.
5. **Camera path (laptop):** click **Start camera**, allow permission, point at a fixture on another screen or a printed QR. Confirm destination + risk appear and the link is not opened.
6. **Phone (optional):** only if you have HTTPS (tunnel) or a setup that satisfies the secure-context rule above; otherwise demo camera on the laptop.

### Other scripts

```bash
npm test          # unit tests (Vitest)
npm run build     # production build
npm run preview   # serve the production build (local redirect helper still available)
npm run lint      # oxlint
```
