import { firebaseConfig, json } from "../server/config.js";

export default {
  fetch(request) {
    if (request.method !== "GET") return json(405, { error: "Use GET." }, { Allow: "GET" });
    return json(200, { firebase: firebaseConfig(process.env.FIREBASE_WEB_CONFIG) });
  },
};
