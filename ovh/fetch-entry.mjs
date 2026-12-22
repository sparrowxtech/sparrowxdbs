// SparrowX Nitro fetch runtime entry (served by ovh/node-server.mjs)
import "#nitro/virtual/polyfills";
import { useNitroApp } from "nitro/app";

const nitroApp = useNitroApp();

export default {
  fetch: (request) => nitroApp.fetch(request),
};
