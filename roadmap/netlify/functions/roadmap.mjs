import { getStore } from "@netlify/blobs";
import { handle } from "../../lib/roadmap-api.mjs";

export default async (req) =>
  handle(req, getStore({ name: "cams-roadmap", consistency: "strong" }), process.env.ROADMAP_EDIT_KEY || "");

export const config = { path: "/api/roadmap" };
