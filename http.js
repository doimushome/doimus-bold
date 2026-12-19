"use strict";

// A small GET/POST client over node:http/https.
//
// Global fetch is undici: its WASM llhttp parser, connection pool and dispatcher
// cost ~13 MiB RSS / ~7 MiB PSS per plugin process, against ~4 / ~1 MiB for the
// same request on node:http (measured in the plugin container, 2026-10-20).
// With ~30 plugin processes on a hub, that is the difference between a
// comfortable and a tight memory budget, so these plugins use this instead.

const http = require("node:http");
const https = require("node:https");

const MAX_REDIRECTS = 5;

function collect(res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    res.on("end", () => resolve(Buffer.concat(chunks)));
    res.on("error", reject);
  });
}

function toResponse(res) {
  return {
    json: () => collect(res).then((buf) => JSON.parse(buf.toString("utf8"))),
  };
}

function httpFetch(url, init = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const mod = target.protocol === "https:" ? https : http;

    const headers = {};
    for (const [key, value] of Object.entries(init.headers || {})) {
      if (value !== undefined && value !== null) headers[key] = value;
    }

    const req = mod.request(target, { method: init.method || "GET", headers }, (res) => {
      const location = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) {
          reject(new Error("maximum redirects exceeded"));
          return;
        }
        const nextInit = { ...init };
        // 301/302/303 rewrite to GET, as fetch does.
        if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303) {
          nextInit.method = "GET";
        }
        resolve(httpFetch(new URL(location, target).toString(), nextInit, redirects + 1));
        return;
      }
      resolve(toResponse(res));
    });

    req.on("error", reject);
    req.end();
  });
}

module.exports = { httpFetch };
