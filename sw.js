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
  workbox.precacheAndRoute([{
    "url": "sw-notifications.js",
    "revision": "465aaca6f0a80b8b6c9da700af040815"
  }, {
    "url": "registerSW.js",
    "revision": null
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": null
  }, {
    "url": "pwa-512x512.png",
    "revision": null
  }, {
    "url": "pwa-192x192.png",
    "revision": null
  }, {
    "url": "index.html",
    "revision": null
  }, {
    "url": "icon.svg",
    "revision": null
  }, {
    "url": "firebase-messaging-sw.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": null
  }, {
    "url": "js/customer.js",
    "revision": "b6f1a621f4bf21943f5ccdf58d739232"
  }, {
    "url": "css/styles.css",
    "revision": null
  }, {
    "url": "branding/customer/apple-touch-icon.png",
    "revision": "ac396e46f0929d7327b5707502eccc32"
  }, {
    "url": "branding/customer/customer-icon-192.png",
    "revision": "ec69fc41ec2bdb32b72388a572f52214"
  }, {
    "url": "branding/customer/customer-icon-512.png",
    "revision": "76c87cb7a1865035e2278771a09e2ddc"
  }, {
    "url": "branding/customer/customer-maskable-512.png",
    "revision": "d399b3e1c4830a57dac575ea832fb505"
  }, {
    "url": "branding/customer/favicon.png",
    "revision": "deee18a178497e24a0e31ec5bc1723a7"
  }, {
    "url": "manifest.webmanifest",
    "revision": "699e9258b091ccc5ffb3634a005fa5b2"
  }], {});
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
