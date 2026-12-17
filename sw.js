/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([
  {
    "url": "sw-notifications.js",
    "revision": "465aaca6f0a80b8b6c9da700af040815"
  },
  {
    "url": "registerSW.js",
    "revision": "402b66900e731ca748771b6fc5e7a068"
  },
  {
    "url": "pwa-maskable-512x512.png",
    "revision": "e38e04908907d10583bec38ed9066377"
  },
  {
    "url": "pwa-512x512.png",
    "revision": "7d0934a62de6595dc0ab8f83b9e0b9e7"
  },
  {
    "url": "pwa-192x192.png",
    "revision": "0301f40332cc3004c597fdc1e43a5b15"
  },
  {
    "url": "index.html",
    "revision": "0cd3fbdb322a97c78ba534ace87b8006"
  },
  {
    "url": "firebase-messaging-sw.js",
    "revision": "9327b398507f31c1625a572cf451a00f"
  },
  {
    "url": "apple-touch-icon.png",
    "revision": "3f7cd7d92c1dcfc5808301d34b9c734f"
  },
  {
    "url": "favicon.ico",
    "revision": "c69e90719680fcfccb6ebd341b867c20"
  },
  {
    "url": "js/customer.js",
    "revision": "b6f1a621f4bf21943f5ccdf58d739232"
  },
  {
    "url": "css/styles.css",
    "revision": "c20b226646df833f2fdee50d1ea926f4"
  },
  {
    "url": "css/premium-3d-theme.css",
    "revision": "619f6d840a5cc3e66e8333f4a765e19c"
  },
  {
    "url": "branding/customer/apple-touch-icon.png",
    "revision": "3f7cd7d92c1dcfc5808301d34b9c734f"
  },
  {
    "url": "branding/customer/customer-icon-192.png",
    "revision": "0301f40332cc3004c597fdc1e43a5b15"
  },
  {
    "url": "branding/customer/customer-icon-512.png",
    "revision": "7d0934a62de6595dc0ab8f83b9e0b9e7"
  },
  {
    "url": "branding/customer/customer-maskable-512.png",
    "revision": "e38e04908907d10583bec38ed9066377"
  },
  {
    "url": "branding/customer/favicon.png",
    "revision": "c3cb9e95c4a258fc72306df0888f7ffa"
  },
  {
    "url": "manifest.webmanifest",
    "revision": "4aff5b6ce1640bed3519b2b36ec017c5"
  }
], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html")));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 15,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 25,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/botline-media\.s3\.ap-southeast-1\.amazonaws\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "dera-menu-images",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 300,
      maxAgeSeconds: 5184000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
