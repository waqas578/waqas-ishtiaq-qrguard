QRGuard demo fixtures

Drop these onto the upload area after running: npm run dev
Prefer http://localhost:5173 so the redirect fixture matches.

url-demo.png         -> https://example.com/qrguard-demo          (low risk)
text-payload.png     -> QRGuard demo text payload                 (low risk)
mailto-demo.png      -> mailto:demo@example.com                   (medium risk)
high-risk-demo.png   -> javascript:alert('QRGuard-demo')          (high risk)
http-demo.png        -> http://example.com/                       (medium: plain http)
redirect-demo.png    -> http://localhost:5173/demo-redirect/start (medium: http + host change)
no-qr.png            -> expected decode error (no QR in image)
