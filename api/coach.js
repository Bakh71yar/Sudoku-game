import { createCoachHandler } from "../server/coach.js";
import { firebaseConfig } from "../server/config.js";

export default {
  fetch: createCoachHandler({
    apiKey: process.env.GROQ_API_KEY,
    firebaseKey: firebaseConfig(process.env.FIREBASE_WEB_CONFIG)?.apiKey,
    model: process.env.GROQ_MODEL || undefined,
  }),
};
