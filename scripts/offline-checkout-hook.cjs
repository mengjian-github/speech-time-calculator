// Loaded into the wrangler (Node) process with --require before `wrangler dev`
// starts. Local dev performs outbound fetches in this very process, so a fetch
// aimed at the mock provider's loopback address is answered here without any
// network listener (workerd itself refuses loopback targets). The captured
// requests go to a JSONL log the harness reads, replacing an HTTP mock.
const fs = require("node:fs");
const MOCK_PORT = process.env.OFFLINE_MOCK_PORT;
const LOG = process.env.OFFLINE_MOCK_LOG;
if (MOCK_PORT && LOG) {
  const original = globalThis.fetch;
  if (typeof original === "function") {
    globalThis.fetch = function (input, init) {
      const url = typeof input === "string" ? input : input && input.url;
      let u = null;
      try { u = new URL(url); } catch { u = null; }
      if (u && (u.hostname === "127.0.0.1" || u.hostname === "localhost") && u.port === String(MOCK_PORT)) {
        let body = init && init.body != null ? init.body : null;
        if (body != null && typeof body !== "string") body = String(body);
        try {
          fs.appendFileSync(LOG, JSON.stringify({
            method: (init && init.method) || "GET",
            path: u.pathname + u.search,
            body,
          }) + "\n");
        } catch { /* capture is best-effort */ }
        return Promise.resolve(new Response(
          JSON.stringify({
            id: "cs_test_mock",
            url: `http://127.0.0.1:${MOCK_PORT}/mock-hosted-checkout`,
            object: "checkout.session",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ));
      }
      return original.call(this, input, init);
    };
  }

  // Undici's fetch bypasses globalThis patches, and wrangler's outbound proxy
  // speaks raw HTTP over Node's http module: intercept at the module layer.
  const http = require("node:http");
  const https = require("node:https");
  const mockReply = Buffer.from(
    JSON.stringify({
      id: "cs_test_mock",
      url: `http://127.0.0.1:${MOCK_PORT}/mock-hosted-checkout`,
      object: "checkout.session",
    }),
  );
  const intercept = (mod, isTls) => {
    const originalRequest = mod.request;
    mod.request = function (options, cb) {
      const opts = typeof options === "string" ? new URL(options) : options;
      let host = null;
      let port = null;
      let path = null;
      let method = "GET";
      let bodyOut = null;
      if (opts instanceof URL) {
        host = opts.hostname;
        port = opts.port || (isTls ? 443 : 80);
        path = opts.pathname + opts.search;
      } else if (opts) {
        host = opts.hostname || opts.host;
        port = String(opts.port || (isTls ? 443 : 80));
        path = opts.path || "/";
        method = opts.method || "GET";
        bodyOut = opts.body ?? null;
        if (bodyOut != null && typeof bodyOut !== "string") {
          try { bodyOut = String(bodyOut); } catch { bodyOut = null; }
        }
      }
      if ((host === "127.0.0.1" || host === "localhost") && port === String(MOCK_PORT)) {
        try {
          fs.appendFileSync(LOG, JSON.stringify({ method, path, body: bodyOut }) + "\n");
        } catch { /* capture is best-effort */ }
        const req = new http.IncomingMessage(() => true);
        req.method = method;
        req.url = path;
        req.headers = { "content-type": "application/json" };
        const res = new http.ServerResponse(req);
        res.statusCode = 200;
        if (typeof cb === "function") cb(res);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(mockReply);
        return new http.ClientRequest("http://127.0.0.1/intercepted");
      }
      return originalRequest.call(this, options, cb);
    };
  };
  intercept(http, false);
  intercept(https, true);
}
